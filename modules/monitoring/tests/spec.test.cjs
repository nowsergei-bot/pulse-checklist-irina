const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSpecSheet, matchFrame, frameRowsFromTasks, splitParts } = require('../server/lib/spec.cjs');

function sheet(head, rows) {
  const cells = { C3: head.title, C4: head.classHint };
  rows.forEach((r, i) => {
    const row = 9 + i;
    [cells[`B${row}`], cells[`C${row}`], cells[`D${row}`], cells[`E${row}`]] = r;
  });
  return (address) => cells[address];
}

const standard = {
  id: 1,
  name: 'Модуль без письма',
  rows: [
    ['Listening', 'basic', 5], ['Listening', 'advanced', 5], ['Reading', 'basic', 5], ['Reading', 'advanced', 5],
    ['Grammar', 'basic', 5], ['Grammar', 'advanced', 10], ['Vocabulary', 'basic', 5], ['Vocabulary', 'advanced', 10],
  ].map(([section, level, points]) => ({ section, level, points })),
};

const rowsOf = (list) => list.map(([s, l, p]) => [s, l, `${s}: ${l.toLowerCase()}`, p]);

test('общая спецификация совпадает со схемой «Модуль без письма»', () => {
  const spec = parseSpecSheet(sheet({ title: 'Модуль 1' }, rowsOf([
    ['Listening', 'Базовый', 5], ['Listening', 'Повышенный', 5], ['Reading', 'Базовый', 5], ['Reading', 'Повышенный', 5],
    ['Grammar', 'Базовый', 5], ['Grammar', 'Повышенный', 10], ['Vocabulary', 'Базовый', 5], ['Vocabulary', 'Повышенный', 10],
  ])));
  assert.deepEqual(spec.errors, []);
  assert.equal(spec.max_points, 50);
  const m = matchFrame(spec.tasks, [standard]);
  assert.equal(m.matched, true);
  assert.deepEqual(splitParts(spec.tasks).map(p => p.name), ['Тест']);
});

test('спецификация на 38 баллов: расхождения с ближайшей схемой и новая схема', () => {
  const spec = parseSpecSheet(sheet({ title: 'Модуль 1', classHint: '1' }, rowsOf([
    ['Listening', 'Базовый', 8], ['Reading', 'Базовый', 10], ['Grammar', 'Базовый', 5], ['Grammar', 'Повышенный', 5],
    ['Vocabulary', 'Базовый', 5], ['Vocabulary', 'Повышенный', 5],
  ])));
  assert.deepEqual(spec.errors, []);
  assert.equal(spec.max_points, 38);
  assert.equal(spec.class_hint, '1');
  const m = matchFrame(spec.tasks, [standard]);
  assert.equal(m.matched, false);
  assert.deepEqual(m.diffs.map(d => d.text), [
    'Listening, базовый: нужно 5, сейчас 8',
    'Listening, повышенный: нужно 5, сейчас 0',
    'Reading, базовый: нужно 5, сейчас 10',
    'Reading, повышенный: нужно 5, сейчас 0',
    'Grammar, повышенный: нужно 10, сейчас 5',
    'Vocabulary, повышенный: нужно 10, сейчас 5',
  ]);
  const own = { id: 2, name: 'Модуль 1, 1 класс', rows: frameRowsFromTasks(spec.tasks) };
  assert.equal(matchFrame(spec.tasks, [standard, own]).frame.id, 2);
});

test('ошибки строк', () => {
  const spec = parseSpecSheet(sheet({ title: '' }, [
    ['Listening', 'Базовый', 'Задание', ''],
    ['Speeking', 'Базовый', 'Задание', 5],
    ['Grammar', 'Средний', 'Задание', 5],
    ['Grammar', 'Базовый', 'Задание', 2.5],
  ]));
  assert.deepEqual(spec.errors, [
    'Не указана работа (C3)',
    'Строка 9: дополните раздел, уровень, задание и баллы',
    'Строка 10: раздел «Speeking» не из справочника',
    'Строка 11: уровень «Средний» не из справочника',
    'Строка 12: балл должен быть целым числом от 1',
  ]);
});

test('у вида не module одна часть «Тест», у module Writing уходит в «Письмо»', () => {
  const tasks = [{ section: 'Writing' }, { section: 'Grammar' }];
  assert.deepEqual(splitParts(tasks, 'module').map(p => p.name), ['Письмо', 'Тест']);
  assert.deepEqual(splitParts(tasks, 'placement').map(p => p.name), ['Тест']);
});

test('сервер берёт из присланных ячеек только адреса шаблона', () => {
  const { cellReader } = require('../server/specs.cjs');
  const cell = cellReader({ C3: 'Модуль 1', B9: 'Listening', E28: 5, E108: 1, G9: '0 / 2', H9: 'Ex 6, 3', A1: 'лишнее', I9: 'лишнее', B109: 'лишнее', B8: 'лишнее', C7: 'лишнее', D9: { x: 1 } });
  assert.equal(cell('C3'), 'Модуль 1');
  assert.equal(cell('B9'), 'Listening');
  assert.equal(cell('E28'), '5');
  assert.equal(cell('E108'), '1', 'Модуль 2: строки до 108');
  assert.equal(cell('G9'), '0 / 2');
  assert.equal(cell('H9'), 'Ex 6, 3');
  assert.equal(cell('A1'), undefined);
  assert.equal(cell('I9'), undefined);
  assert.equal(cell('B109'), undefined);
  assert.equal(cell('B8'), undefined);
  assert.equal(cell('C7'), undefined);
  assert.equal(cell('D9'), undefined);
});

test('Модуль 2: 50 строк, русские разделы, допустимые значения и номер в бланке', () => {
  const cells = { C3: 'Модуль 2', C4: '8' };
  for (let i = 1; i <= 50; i += 1) {
    const row = 8 + i;
    const section = i <= 10 ? 'Аудирование' : i <= 20 ? 'Чтение' : i <= 35 ? 'Грамматика' : 'Лексика';
    const basic = [[1, 5], [11, 15], [21, 25], [36, 40]].some(([a, b]) => i >= a && i <= b);
    Object.assign(cells, { [`B${row}`]: section, [`C${row}`]: basic ? 'базовый' : 'повышенный', [`D${row}`]: String(i), [`E${row}`]: 1,
      [`G${row}`]: (i >= 26 && i <= 30) || i >= 46 ? '0 / 0,5 / 1' : '0 / 1', [`H${row}`]: i === 28 ? 'Ex 6, 3' : undefined });
  }
  const spec = parseSpecSheet((a) => cells[a]);
  assert.deepEqual(spec.errors, []);
  assert.equal(spec.tasks.length, 50);
  assert.equal(spec.max_points, 50);
  assert.equal(matchFrame(spec.tasks, [standard]).matched, true);
  assert.deepEqual(spec.tasks.filter(t => t.values === 'half').map(t => t.title), ['26', '27', '28', '29', '30', '46', '47', '48', '49', '50']);
  assert.equal(spec.tasks.filter(t => t.values === 'int').length, 40);
  assert.equal(spec.tasks[27].blank_label, 'Ex 6, 3');
  assert.equal(spec.tasks[0].blank_label, null);
});

test('Модуль 2, 9 класс: письмо повышенного уровня, блоки; 11 класс: «0 / 2»; непонятные значения', () => {
  const spec = parseSpecSheet(sheet({ title: 'Модуль 2', classHint: '9' }, [
    ['Аудирование', 'базовый', '1-4', 4], ['Письмо', 'повышенный', '35', 10],
  ]));
  assert.deepEqual(spec.errors, []);
  assert.deepEqual(spec.tasks.map(t => [t.section, t.level, t.max_points]), [['Listening', 'basic', 4], ['Writing', 'advanced', 10]]);
  const { valuesRule } = require('../server/lib/spec.cjs');
  assert.equal(valuesRule('0 / 2', 2), 'zero_or_max');
  assert.equal(valuesRule('целые от 0 до 6', 6), 'int');
  assert.equal(valuesRule('0 / 1', 1), 'int');
  assert.equal(valuesRule('', 4), 'int');
  assert.equal(valuesRule('целые от 0 до 5', 4), null);
  assert.equal(valuesRule('0 / 3', 2), null);
  const bad = parseSpecSheet((a) => ({ C3: 'Модуль 2', B9: 'Грамматика', C9: 'повышенный', D9: '26', E9: 2, G9: '0 / 1' })[a]);
  assert.deepEqual(bad.errors, ['Строка 9: допустимые значения «0 / 1» не подходят. Можно: целые от 0 до 2, шаг 0,5 или только 0 и 2']);
});
