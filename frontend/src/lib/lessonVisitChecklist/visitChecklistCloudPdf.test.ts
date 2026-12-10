import { VCD_PDF_CAPTURE_CLASS, VCD_PDF_HIDE_CLASS, VCD_PDF_KEEP_SELECTORS } from './visitChecklistCloudPdfMeta.ts';
import assert from 'node:assert/strict';
import test from 'node:test';

test('PDF hide class stays the one used on export buttons', () => {
  assert.equal(VCD_PDF_HIDE_CLASS, 'vcd-pdf-hide');
  assert.equal(VCD_PDF_CAPTURE_CLASS, 'vcd-pdf-capture');
});

test('keep-together selectors cover card blocks, not chrome', () => {
  assert.ok(VCD_PDF_KEEP_SELECTORS.includes('.vcd-chart'));
  assert.ok(VCD_PDF_KEEP_SELECTORS.includes('.vcd-visit'));
  assert.ok(VCD_PDF_KEEP_SELECTORS.includes('.vcd-insights'));
  assert.ok(VCD_PDF_KEEP_SELECTORS.includes('.vcd-draft'));
  assert.ok(VCD_PDF_KEEP_SELECTORS.includes('.vcd-bars'));
  assert.ok(VCD_PDF_KEEP_SELECTORS.includes('.vcd-answers__sec'));
  assert.ok(VCD_PDF_KEEP_SELECTORS.includes('.vcd-card__head'));
  assert.ok(!VCD_PDF_KEEP_SELECTORS.some((sel) => sel.includes('vcd-pdf-hide')));
  assert.ok(!VCD_PDF_KEEP_SELECTORS.some((sel) => sel.includes('vcd-card__photo')));
});

test('dashboard card PDF opens constructor; teacher cabinet uses vector generator', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { join } = await import('node:path');
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const dash = readFileSync(join(root, 'pages/visitChecklistCloud/VisitChecklistCloudDashboardPage.tsx'), 'utf8');
  const teacher = readFileSync(join(root, 'pages/visitChecklistCloud/VisitChecklistTeacherCabinetPage.tsx'), 'utf8');
  const pdfLib = readFileSync(join(root, 'lib/lessonVisitChecklist/visitChecklistCloudPdf.ts'), 'utf8');
  assert.match(dash, /VisitChecklistPdfBuilderDialog/);
  assert.match(dash, /downloadVisitChecklistPdf\(/);
  assert.match(teacher, /downloadTeacherCardPdf/);
  assert.match(teacher, /defaultTeacherCardTemplate/);
  assert.doesNotMatch(teacher, /listVisitChecklistPdfTemplates/);
  assert.doesNotMatch(teacher, /downloadVisitChecklistPdf\(/);
  assert.match(pdfLib, /export async function downloadVisitChecklistPdf/);
  assert.match(pdfLib, /captureElementToPdfA4Blob/);
  assert.match(teacher, /PDF failures must not re-open the stage overlay/);
});

test('visit-checklist analytics opens vector PDF builder on teacher download', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { join } = await import('node:path');
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const ws = readFileSync(join(root, 'hooks/useVisitChecklistAnalyticsWorkspace.ts'), 'utf8');
  const page = readFileSync(join(root, 'pages/visitChecklistAnalytics/VisitChecklistAnalyticsPage.tsx'), 'utf8');
  assert.match(ws, /fetchVisitChecklistTeacherDashCard/);
  assert.match(ws, /pdfBuilderOpen/);
  assert.match(page, /VisitChecklistPdfBuilderDialog/);
});

test('staff lesson and survey exports use constructor shells', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { join } = await import('node:path');
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const excel = readFileSync(join(root, 'pages/ExcelAnalyticsPublicViewPage.tsx'), 'utf8');
  const addEd = readFileSync(join(root, 'pages/AdditionalEducationProjectPage.tsx'), 'utf8');
  const survey = readFileSync(join(root, 'components/SurveyAnalyticsPdfExport.tsx'), 'utf8');
  assert.match(excel, /LessonAnalyticsPdfConstructorModal/);
  assert.match(addEd, /LessonAnalyticsPdfConstructorModal/);
  assert.match(survey, /survey-analytics-pdf-dialog/);
});

/* ───────────── PDF «Отчёт по уроку» и «Сводка по педагогу» (ТЗ 10.12.2026, тест 6.7) ───────────── */
test('PDF 6.7: отчёты открываются, только палитра графит/бордо, шрифт Lato, логотип, номера страниц', async () => {
  const { readFileSync } = await import('node:fs');
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const { buildLessonReport, lessonObservations } = await import('./visitChecklistReport.ts');
  const { lessonPdfData, teacherPdfData } = await import('./reportPresentation.ts');
  const pdf = await import('./visitChecklistCloudPdf.ts');
  const seed = JSON.parse(readFileSync(new URL('./defaultSeed.json', import.meta.url), 'utf8'));
  const q = (code: string) =>
    seed.sections.flatMap((s: { questions: unknown[] }) => s.questions).find((x: { code: string }) => x.code === code);
  const picks: Record<string, number | number[]> = {
    '1.1': 0, '2.1': 1, '2.2': 0, '2.3': 0, '3.1': 0, '3.2': 0, '3.3': 1, '3.5': 1, '3.6': 1, '4.1': 0, '4.2': 0,
    '5.1': [1], '5.2': 1, '5.3': [0], '6.2': 2, '7.1': 0, '8.2': 0, '9.1': 0, '9.3': 0, '10.1': 0, '11.1': 0, '12.1': 2,
  };
  const answers: Record<string, string | string[]> = {};
  for (const [code, i] of Object.entries(picks)) {
    const item = q(code);
    answers[item.id] = Array.isArray(i) ? i.map((k) => item.options[k]) : item.options[i];
  }
  answers[q('12.2').id] = 'Условный текст общих выводов. '.repeat(40);
  const rows = [1, 2].map((id) => ({
    id,
    created_at: '2026-12-02',
    general: { visit_date: '2026-12-02', visitor_name: `Наблюдатель Условный ${id}`, visit_format: 'очно', class_name: '7А', subject: 'Математика', teacher_id: 't1' },
    answers,
  }));
  const directory = { departments: [{ id: 'd1', name: 'Кафедра А' }], teachers: [{ id: 't1', name: 'Учитель Условный', departmentId: 'd1' }] };
  const report = buildLessonReport(rows, seed, directory, new Date('2026-12-10T10:00:00Z'));
  // Шрифт: файлы Lato из папки fonts сайта; в тесте вместо них TTF с кириллицей из pdfjs-dist.
  assert.ok(Object.values(pdf.REPORT_PDF_FONT_FILES).flat().every((f) => /^Lato-/.test(f)));
  const ttf = readFileSync(require.resolve('pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf')).toString('base64');
  // Логотип 1×1 PNG.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const assets = { fonts: { regular: ttf }, logo: { dataUrl: `data:image/png;base64,${png}`, ratio: 3 } };
  const lessonDoc = await pdf.buildLessonReportPdf(lessonPdfData(lessonObservations(report.visits)[0]), assets);
  const teacherDoc = await pdf.buildTeacherSummaryPdf(
    teacherPdfData(report.visits, report.visits[0].teacherKey, { from: '2026-11-09', to: '2027-01-10', label: '2-й модуль' }),
    assets,
  );
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const allowed = new Set(Object.values(pdf.REPORT_PDF_COLORS).map((c) => c.toLowerCase()));
  const hex = (r: number, g: number, b: number) =>
    `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  for (const [doc, title] of [[lessonDoc, 'Отчёт по уроку'], [teacherDoc, 'Сводка по педагогу']] as const) {
    const bytes = new Uint8Array(doc.output('arraybuffer'));
    const raw = Buffer.from(bytes).toString('latin1');
    assert.match(raw, /^%PDF-/);
    assert.match(raw, /\/BaseFont \/LatoReportLight/);
    assert.match(raw, /\/BaseFont \/LatoReportMedium/);
    const parsed = await pdfjs.getDocument({ data: bytes, disableFontFace: true }).promise;
    const pages = parsed.numPages;
    assert.ok(pages >= 1);
    let images = 0;
    for (let n = 1; n <= pages; n++) {
      const page = await parsed.getPage(n);
      const text = (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
      assert.ok(text.includes(`${title} · стр. ${n} из ${pages}`), `нет номера страницы ${n}`);
      const ops = await page.getOperatorList();
      ops.fnArray.forEach((fn, i) => {
        if (fn === pdfjs.OPS.paintImageXObject) images += 1;
        if (fn === pdfjs.OPS.setFillRGBColor || fn === pdfjs.OPS.setStrokeRGBColor) {
          const arg = ops.argsArray[i] as unknown;
          const color =
            typeof arg === 'string'
              ? arg.toLowerCase()
              : Array.isArray(arg) && typeof arg[0] === 'string'
                ? String(arg[0]).toLowerCase()
                : hex(...((arg as number[]).slice(0, 3) as [number, number, number]));
          // jsPDF пишет цвет дробями 0-1: сравниваем с палитрой с допуском округления.
          const rgb = (c: string) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
          const near = [...allowed, '#000000'].some((p) => rgb(p).every((v, k) => Math.abs(v - rgb(color)[k]) <= 2));
          assert.ok(near, `чужой цвет ${color}`);
        }
      });
    }
    // Логотип в шапке каждой страницы.
    assert.equal(images, pages);
  }
  // В палитре нет зелёного, жёлтого и оранжевого: оттенки только серые и бордовые (красный тон, 330-360 и 0-10 градусов).
  for (const c of allowed) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max - min < 0.03) continue;
    const d = max - min;
    const h = max === r ? (60 * ((g - b) / d) + 360) % 360 : max === g ? 60 * ((b - r) / d) + 120 : 60 * ((r - g) / d) + 240;
    assert.ok(h >= 330 || h <= 10, `оттенок ${c} ${Math.round(h)}°`);
  }
});

test('PDF: прямые кавычки в ответах наблюдателей заменяются на «ёлочки»', async () => {
  const { reportQuotes } = await import('./visitChecklistCloudPdf.ts');
  assert.equal(reportQuotes('фронтальные задания "одно для всех"'), 'фронтальные задания «одно для всех»');
  assert.equal(reportQuotes('"а" и "б"'), '«а» и «б»');
  assert.equal(reportQuotes(''), '');
});
