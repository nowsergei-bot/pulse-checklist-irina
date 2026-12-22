import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useApi } from './api';
import { GroupName } from './labels';
import ProspeakingAdmin from './ProspeakingAdmin';
import { dateOnly, dateTime } from './prospeakingDate';
import './prospeaking.css';

// Кабинет учителя PROspeaking: группа, ученик, попытка, ответы. Записи приходят через сервер Пульса.

type Group = { id: number; title: string; parallel: number | null; digital: boolean };
type Attempt = { id: number; kind: string | null; variant: string | null; exam_type: string | null; date: string | null; finished: boolean };
type Task = { description: string | null; text: string | null; questions: string[]; images: number; audio: boolean; audio_questions: number };
type Answer = { id: number | null; number: number | null; title: string | null; state: 'ready' | 'expired' | 'none'; task: Task | null };
type ListedGroup = Group & { own: boolean; students: number; with_attempts: number; last_at: string | null };

function plural(n: number, one: string, few: string, many: string) {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return `${n} ${one}`;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}
const EXAMS: Record<string, string> = { use: 'ЕГЭ', bse: 'ОГЭ' };
const KINDS: Record<string, string> = { exam: 'экзамен', practice: 'тренировка' };
const attemptKind = (a: Attempt) => [a.exam_type && EXAMS[a.exam_type], a.kind && KINDS[a.kind]].filter(Boolean).join(', ');

function Loading({ error }: { error: string }) {
  return error ? <p className="mon-err" role="alert">{error}</p> : <p className="mon-note">Загружаем…</p>;
}

function GroupCards({ base, groups }: { base: string; groups: ListedGroup[] }) {
  return (
    <div className="mon-tcards__grid">
      {groups.map(g => (
        <Link key={g.id} to={`${base}/groups/${g.id}`} className="mon-tcard ps-card">
          <span className="mon-tcard__head"><GroupName group={g} /></span>
          <span>С попытками: {g.with_attempts} из {g.students}</span>
          <span className="mon-muted">{g.last_at ? `Последняя попытка ${dateOnly(g.last_at)}` : 'Попыток пока нет'}</span>
        </Link>
      ))}
    </div>
  );
}

// Учителю приходят только его группы. Администратору данных все: сначала свои, затем остальные с попытками.
function Groups({ base, all }: { base: string; all: boolean }) {
  const { data, error } = useApi<{ groups: ListedGroup[]; updated_at: string | null }>('/prospeaking/groups');
  const [showEmpty, setShowEmpty] = useState(false);
  if (!data) return <Loading error={error} />;
  const own = data.groups.filter(g => g.own);
  const others = data.groups.filter(g => !g.own);
  const empty = others.filter(g => !g.with_attempts).length;
  const shown = others.filter(g => showEmpty || g.with_attempts);
  return (
    <div>
      {own.length || !all ? <h2 className="mon-title">{all ? 'Мои группы' : 'Ваши группы'}</h2> : <h2 className="mon-title">Все группы</h2>}
      <p className="mon-note">{data.updated_at ? `Данные PROspeaking обновлены ${dateTime(data.updated_at)}` : 'Данные PROspeaking ещё не загружены'}</p>
      {!data.groups.length ? <p className="mon-note">За вами не закреплено ни одной группы</p> : null}
      <GroupCards base={base} groups={own} />
      {all ? (
        <>
          {own.length ? <h2 className="mon-title ps-more">Остальные группы</h2> : null}
          {!shown.length ? <p className="mon-note">Попыток в этих группах пока нет</p> : null}
          <GroupCards base={base} groups={shown} />
          {empty ? <button type="button" className="mon-btn ps-more" onClick={() => setShowEmpty(v => !v)}>{showEmpty ? 'Скрыть группы без попыток' : `Показать группы без попыток (${empty})`}</button> : null}
        </>
      ) : null}
    </div>
  );
}

function Crumbs({ items }: { items: { to?: string; label: string }[] }) {
  return (
    <nav className="ps-crumbs" aria-label="Путь">
      {items.map((x, i) => (
        <span key={i}>{x.to ? <Link to={x.to}>{x.label}</Link> : <span aria-current="page">{x.label}</span>}</span>
      ))}
    </nav>
  );
}

function GroupStudents({ base, groupId }: { base: string; groupId: number }) {
  const { data, error } = useApi<{ group: Group; students: { id: number; full_name: string; attempts: number; last_at: string | null }[] }>(`/prospeaking/groups/${groupId}`);
  if (!data) return <Loading error={error} />;
  return (
    <div>
      <Crumbs items={[{ to: base, label: 'Группы' }, { label: data.group.title }]} />
      <h2 className="mon-title"><GroupName group={data.group} /></h2>
      <table className="mon-table ps-table">
        <thead><tr><th>Ученик</th><th className="mon-num">Попыток</th><th>Последняя</th></tr></thead>
        <tbody>
          {data.students.map(s => (
            <tr key={s.id}>
              <td>{s.attempts ? <Link className="ps-link" to={`${base}/groups/${groupId}/students/${s.id}`}>{s.full_name}</Link> : <span className="ps-idle">{s.full_name}</span>}</td>
              <td className="mon-num">{s.attempts || <span className="mon-muted">нет</span>}</td>
              <td>{s.last_at ? dateOnly(s.last_at) : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StudentAttempts({ base, groupId, studentId }: { base: string; groupId: number; studentId: number }) {
  const { data, error } = useApi<{ group: Group; student: { full_name: string }; attempts: (Attempt & { records: number })[] }>(`/prospeaking/groups/${groupId}/students/${studentId}`);
  if (!data) return <Loading error={error} />;
  const here = `${base}/groups/${groupId}`;
  return (
    <div>
      <Crumbs items={[{ to: base, label: 'Группы' }, { to: here, label: data.group.title }, { label: data.student.full_name }]} />
      <h2 className="mon-title">{data.student.full_name}</h2>
      {!data.attempts.length ? <p className="mon-note">Попыток пока нет</p> : (
        <table className="mon-table ps-table">
          <thead><tr><th>Дата</th><th>Вариант</th><th>Вид</th><th>Записи</th></tr></thead>
          <tbody>
            {data.attempts.map(a => (
              <tr key={a.id}>
                <td><Link className="ps-link" to={`${here}/students/${studentId}/attempts/${a.id}`}>{dateTime(a.date)}</Link></td>
                <td>{a.variant || 'Вариант не указан'}</td>
                <td>{attemptKind(a)}{a.finished ? null : <span className="mon-flag">не завершена</span>}</td>
                <td>{a.records ? plural(a.records, 'запись', 'записи', 'записей') : <span className="mon-muted">нет</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// Одновременно звучит только одна запись.
function pauseOthers(own: HTMLAudioElement) {
  document.querySelectorAll<HTMLAudioElement>('audio.ps-audio').forEach(x => { if (x !== own) x.pause(); });
}

type Media = { media_type: string; content_base64: string };
async function loadMedia(path: string) {
  const r = await api<Media>(path);
  const bytes = Uint8Array.from(atob(r.content_base64), c => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: r.media_type }));
}

// Звук загружается по нажатию: каждый запрос заново проверяет право на группу.
// caption: подпись остаётся рядом с открытым плеером, чтобы вопросы интервью не путались.
function Player({ path, label, text, caption = false }: { path: string; label: string; text: string; caption?: boolean }) {
  const [src, setSrc] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const current = useRef('');
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; if (current.current) URL.revokeObjectURL(current.current); };
  }, []);
  const load = async () => {
    setBusy(true);
    setError('');
    try {
      const url = await loadMedia(path);
      if (!alive.current) { URL.revokeObjectURL(url); return; }
      if (current.current) URL.revokeObjectURL(current.current);
      current.current = url;
      setSrc(url);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const player = <audio className="ps-audio" controls autoPlay src={src} aria-label={label} onPlay={e => pauseOthers(e.currentTarget)} onError={() => { setSrc(''); setError('Браузер не смог воспроизвести запись'); }} />;
  if (src) return caption ? <span className="ps-voice"><span>{text}</span>{player}</span> : player;
  return (
    <span className="ps-play">
      <button type="button" className="mon-btn" disabled={busy} onClick={load} aria-label={`Слушать: ${label}`}>{busy ? 'Загружаем…' : text}</button>
      {error ? <span className="mon-err" role="alert">{error}</span> : null}
    </span>
  );
}

function TaskImage({ path, label }: { path: string; label: string }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    let url = '';
    loadMedia(path).then(u => { url = u; if (alive) setSrc(u); else URL.revokeObjectURL(u); }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [path]);
  if (error) return <p className="ps-none">{label}: {error}</p>;
  if (!src) return <p className="mon-muted">{label}: загружаем…</p>;
  return <a className="ps-image" href={src} target="_blank" rel="noreferrer" title="Открыть крупно"><img src={src} alt={label} /></a>;
}

// Само задание рядом с ответом: то, что видел и слышал ученик.
function TaskMaterials({ task, path }: { task: Task; path: string }) {
  const times = (n: number) => Array.from({ length: n }, (_, i) => i);
  const empty = !task.description && !task.text && !task.questions.length && !task.images && !task.audio && !task.audio_questions;
  if (empty) return <p className="ps-none">Материалов задания в PROspeaking нет</p>;
  return (
    <div className="ps-task">
      {task.description ? <p className="ps-task__lead">{task.description}</p> : null}
      {task.text ? <p className="ps-task__text">{task.text}</p> : null}
      {task.questions.length ? <ol className="ps-task__list">{task.questions.map((q, i) => <li key={i}>{q}</li>)}</ol> : null}
      {task.images ? <div className="ps-images">{times(task.images).map(i => <TaskImage key={i} path={`${path}/images/${i}`} label={`Картинка ${i + 1}`} />)}</div> : null}
      {task.audio || task.audio_questions ? (
        <div className="ps-voices">
          {task.audio ? <Player path={`${path}/intro/0`} label="Вступление интервью" text="Вступление" caption /> : null}
          {times(task.audio_questions).map(i => <Player key={i} path={`${path}/questions/${i}`} label={`Вопрос интервью ${i + 1}`} text={`Вопрос ${i + 1}`} caption />)}
        </div>
      ) : null}
    </div>
  );
}

function AttemptAnswers({ base, groupId, studentId, attemptId }: { base: string; groupId: number; studentId: number; attemptId: number }) {
  const { data, error } = useApi<{ group: Group; student: { full_name: string }; attempt: Attempt; answers: Answer[]; audio_enabled: boolean }>(
    `/prospeaking/groups/${groupId}/students/${studentId}/attempts/${attemptId}`,
  );
  if (!data) return <Loading error={error} />;
  const here = `${base}/groups/${groupId}`;
  const a = data.attempt;
  return (
    <div>
      <Crumbs items={[{ to: base, label: 'Группы' }, { to: here, label: data.group.title }, { to: `${here}/students/${studentId}`, label: data.student.full_name }, { label: dateTime(a.date) }]} />
      <h2 className="mon-title">{a.variant || 'Вариант не указан'}</h2>
      <p className="ps-meta">{data.student.full_name}, {dateTime(a.date)} <span className="mon-muted">{attemptKind(a)}</span>{a.finished ? null : <span className="mon-flag">не завершена</span>}</p>
      {!data.answers.length ? <p className="mon-note">Ответов в этой попытке нет</p> : null}
      <ol className="ps-answers">
        {data.answers.map((x, i) => {
          const name = x.number ? `Задание ${x.number}` : 'Номер задания не определён';
          return (
            <li key={x.id ?? `none-${i}`} className="ps-answer">
              <div className="ps-answer__sound">
                <span className="ps-answer__n">{name}</span>
                {x.title ? <span className="mon-muted">{x.title}</span> : null}
                <div className="ps-answer__play">
                  {x.state === 'ready' && x.id && data.audio_enabled ? <Player path={`/prospeaking/groups/${groupId}/answers/${x.id}/audio`} label={`${name}, ответ ученика`} text="Слушать ответ" /> : null}
                  {x.state === 'ready' && !data.audio_enabled ? <span className="ps-none">Прослушивание пока не включено</span> : null}
                  {x.state === 'expired' ? <span className="ps-none">Нет записи: срок хранения в PROspeaking закончился</span> : null}
                  {x.state === 'none' ? <span className="ps-none">Нет записи</span> : null}
                </div>
              </div>
              {x.task && x.id ? <TaskMaterials task={x.task} path={`/prospeaking/groups/${groupId}/answers/${x.id}/task`} /> : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export default function ProspeakingPage({ base, sub, access }: { base: string; sub: string; access: { groups: boolean; admin: boolean } }) {
  const root = `${base}/prospeaking`;
  const adminUrl = `${root}/admin`;
  const rest = sub.slice('/prospeaking'.length) || '/';
  const m = rest.match(/^\/groups\/(\d+)(?:\/students\/(\d+)(?:\/attempts\/(\d+))?)?$/);
  const admin = rest === '/admin';
  let content;
  if (admin && access.admin) content = <ProspeakingAdmin />;
  else if (admin || !access.groups) content = <p className="mon-err" role="alert">Нет доступа</p>;
  else if (rest === '/') content = <Groups base={root} all={access.admin} />;
  else if (m?.[3]) content = <AttemptAnswers key={rest} base={root} groupId={Number(m[1])} studentId={Number(m[2])} attemptId={Number(m[3])} />;
  else if (m?.[2]) content = <StudentAttempts key={rest} base={root} groupId={Number(m[1])} studentId={Number(m[2])} />;
  else if (m) content = <GroupStudents key={rest} base={root} groupId={Number(m[1])} />;
  else content = <p className="mon-note">Страница не найдена</p>;
  return (
    <div>
      {access.admin && (rest === '/' || rest === '/admin') ? (
        <p className="ps-switch">{admin ? <Link className="ps-link" to={root}>Группы</Link> : <Link className="ps-link" to={adminUrl}>Загрузка и проверка совпадений</Link>}</p>
      ) : null}
      {content}
    </div>
  );
}
