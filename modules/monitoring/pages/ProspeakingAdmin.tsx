import { useState } from 'react';
import { api, useApi } from './api';
import Dialog from './Dialog';
import { dateTime } from './prospeakingDate';

// Только data_admin: загрузка из PROspeaking и ручная проверка совпадений. Записей и ответов здесь нет.

type Person = { id: number; full_name: string; cls?: string | null };
type Profile = { name: string | null; cls: string | null; school: string | null };
type Data = {
  key_set: boolean; audio_enabled: boolean;
  state: { last_success_at: string | null; running_since: string | null; last_error: string | null; last_error_at: string | null };
  pending: { external_id: number; profile: Profile; reason: string; candidates: Person[] }[];
  linked: { external_id: number; how: 'auto' | 'manual'; decided_by: string | null; student: Person | null }[];
  rejected: { external_id: number; profile: Profile; decided_by: string | null }[];
};

const ERRORS: Record<string, string> = {
  key_rejected: 'PROspeaking не принял ключ', unavailable: 'PROspeaking не отвечал', bad_response: 'PROspeaking прислал данные в неожиданном виде',
  no_key: 'ключ не задан', interrupted: 'загрузку прервала другая загрузка',
};
const person = (p: Person | null) => (p ? [p.full_name, p.cls].filter(Boolean).join(', ') : 'Ученика уже нет в Пульсе');

function Search({ onPick }: { onPick: (p: Person) => void }) {
  const [q, setQ] = useState('');
  const { data } = useApi<{ students: Person[] }>(q.trim().length > 2 ? `/rosters/search?q=${encodeURIComponent(q.trim())}` : null);
  return (
    <div className="ps-search">
      <input className="mon-input" value={q} onChange={e => setQ(e.target.value)} placeholder="Найти ученика по фамилии" aria-label="Найти ученика по фамилии" />
      {q.trim().length > 2 && data ? data.students.slice(0, 6).map(s => <button key={s.id} type="button" className="mon-btn" onClick={() => onPick(s)}>{s.full_name}</button>) : null}
    </div>
  );
}

export default function ProspeakingAdmin() {
  const { data, error, reload } = useApi<Data>('/prospeaking/admin');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const [ask, setAsk] = useState<{ title: string; text: string; label: string; path: string; body: object } | null>(null);
  const [showLinked, setShowLinked] = useState(false);

  const run = async (path: string, body: object, done: string) => {
    setBusy(true); setNote(''); setProblem('');
    try { await api(`/prospeaking/admin${path}`, { method: 'POST', body }); setNote(done); } catch (e) { setProblem((e as Error).message); }
    setBusy(false); setAsk(null); reload();
  };
  if (!data) return error ? <p className="mon-err" role="alert">{error}</p> : <p className="mon-note">Загружаем…</p>;
  const { state } = data;
  const confirm = (x: Data['pending'][number], p: Person) => setAsk({
    title: 'Привязать ученика?', text: `Анкета PROspeaking: ${[x.profile.name, x.profile.cls].filter(Boolean).join(', ')}. Ученик Пульса: ${person(p)}. Его ответы увидит учитель группы.`,
    label: 'Привязать', path: `/links/${x.external_id}/confirm`, body: { student_id: p.id },
  });
  return (
    <div>
      <h2 className="mon-title">Загрузка и проверка совпадений</h2>
      <div className="mon-actions">
        <button type="button" className="mon-btn mon-btn--primary" disabled={busy || !data.key_set} onClick={() => run('/sync', {}, 'Данные обновлены')}>{busy ? 'Обновляем…' : 'Обновить сейчас'}</button>
        <span className="mon-note">{state.last_success_at ? `Последнее обновление ${dateTime(state.last_success_at)}` : 'Загрузки ещё не было'}</span>
      </div>
      {!data.key_set ? <p className="mon-note--warn">Ключ PROspeaking на сервере не задан, загрузка невозможна.</p> : null}
      {!data.audio_enabled ? <p className="mon-note--warn">Прослушивание выключено: учителя видят попытки, но не могут включить запись.</p> : null}
      {state.last_error ? <p className="mon-note--warn">Последняя загрузка не удалась ({state.last_error_at ? dateTime(state.last_error_at) : ''}): {ERRORS[state.last_error] || 'внутренняя ошибка'}. Прежние данные сохранены.</p> : null}
      {note ? <p className="mon-note" role="status">{note}</p> : null}
      {problem ? <p className="mon-err" role="alert">{problem}</p> : null}

      <h3 className="ps-h3">Нужно решение: {data.pending.length}</h3>
      {data.pending.length ? (
        <table className="mon-table ps-table">
          <thead><tr><th>Анкета PROspeaking</th><th>Почему не привязан</th><th>Ученик Пульса</th><th /></tr></thead>
          <tbody>
            {data.pending.map(x => (
              <tr key={x.external_id}>
                <td>{x.profile.name || 'ФИО не указано'}<div className="mon-muted">{x.profile.cls || 'класс не указан'}, {x.profile.school || 'школа не указана'}</div></td>
                <td>{x.reason}</td>
                <td>
                  <div className="ps-picks">{x.candidates.map(p => <button key={p.id} type="button" className="mon-btn" onClick={() => confirm(x, p)}>{person(p)}</button>)}</div>
                  <Search onPick={p => confirm(x, p)} />
                </td>
                <td><button type="button" className="mon-btn mon-btn--ghost" onClick={() => run(`/links/${x.external_id}/reject`, {}, 'Анкета отклонена')}>Не наш ученик</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="mon-note">Спорных анкет нет</p>}

      <h3 className="ps-h3">Привязаны: {data.linked.length} <button type="button" className="mon-btn mon-btn--ghost" onClick={() => setShowLinked(v => !v)}>{showLinked ? 'Скрыть' : 'Показать'}</button></h3>
      {showLinked ? (
        <table className="mon-table ps-table">
          <thead><tr><th>Ученик Пульса</th><th>Как привязан</th><th /></tr></thead>
          <tbody>
            {data.linked.map(x => (
              <tr key={x.external_id}>
                <td>{person(x.student)}</td>
                <td>{x.how === 'auto' ? 'Совпали ФИО, школа и класс' : `Вручную, ${x.decided_by || ''}`}</td>
                <td><button type="button" className="mon-btn mon-btn--ghost" onClick={() => setAsk({
                  title: 'Снять связь?', text: `${person(x.student)}: попытки PROspeaking исчезнут из Пульса, анкета вернётся в список для решения. В самом PROspeaking ничего не изменится.`,
                  label: 'Снять связь', path: `/links/${x.external_id}/unlink`, body: {},
                })}>Снять связь</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {data.rejected.length ? <h3 className="ps-h3">Отклонены: {data.rejected.length}</h3> : null}
      {data.rejected.map(x => (
        <p key={x.external_id} className="ps-rejected">{x.profile.name || 'ФИО не указано'} <button type="button" className="mon-btn mon-btn--ghost" onClick={() => run(`/links/${x.external_id}/unlink`, {}, 'Анкета возвращена в список')}>Вернуть в список</button></p>
      ))}

      {ask ? <Dialog title={ask.title} confirmLabel={ask.label} busy={busy} onCancel={() => setAsk(null)} onConfirm={() => run(ask.path, ask.body, ask.label === 'Привязать' ? 'Ученик привязан. Чтобы пришли его попытки, нажмите «Обновить сейчас».' : 'Связь снята')}><p>{ask.text}</p></Dialog> : null}
    </div>
  );
}
