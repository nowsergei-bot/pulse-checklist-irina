import {
  captureElementToPdfA4Blob,
  PDF_CARD_KEEP_TOGETHER_CLASS,
} from '../pdf/captureElementToPdfA4';
import { humanizeHtml2CanvasPdfError } from '../pdf/html2canvasPdfErrors';
import { downloadPdfBlobAsFile } from '../pdf/surveyAnalyticsPdf';
import { yieldToMain } from '../yieldToMain';
import { VCD_PDF_CAPTURE_CLASS, VCD_PDF_HIDE_CLASS, VCD_PDF_KEEP_SELECTORS } from './visitChecklistCloudPdfMeta';
import { boostVisitChecklistPdfChartInk } from './visitChecklistCloudPdfInk';
import type { jsPDF } from 'jspdf';
import {
  displayScore,
  levelLower,
  observerSummaryText,
  reportLevelTone,
  reportPercentTone,
  REPORT_BLOCKS,
  REPORT_WEAK_NOTE,
  reportBlockName,
  shortName,
  type LessonPdfData,
  type ReportTone,
  type TeacherLessonReport,
  type TeacherLessonReportNoScores,
  type TeacherLessonReportWithScores,
  type TeacherPdfData,
} from './reportPresentation';

export { VCD_PDF_CAPTURE_CLASS, VCD_PDF_HIDE_CLASS, VCD_PDF_KEEP_SELECTORS } from './visitChecklistCloudPdfMeta';
export { boostVisitChecklistPdfChartInk } from './visitChecklistCloudPdfInk';

const EXPAND_OVERFLOW_SELECTORS = [
  '.vcd-card',
  '.vcd-chart',
  '.vcd-chart__body',
  '.vcd-insights',
  '.vcd-draft',
  '.vcd-visit',
  '.vcd-answers',
  '.vcd-teacher-charts',
  '.vcd-charts',
  '.vcd-methodist',
  '.vcd-ai-report',
  '.vcd-school-ai',
  '.recharts-wrapper',
  '.recharts-responsive-container',
  '.recharts-surface',
];

type SavedStyle = { el: HTMLElement; cssText: string };
type SavedAttr = { el: HTMLElement; name: string; value: string | null };

function saveStyle(el: HTMLElement): SavedStyle {
  return { el, cssText: el.style.cssText };
}

function restoreAll(saved: SavedStyle[]): void {
  for (let i = saved.length - 1; i >= 0; i--) {
    saved[i]!.el.style.cssText = saved[i]!.cssText;
  }
}

export async function waitForPdfImages(root: HTMLElement, timeoutMs = 2500): Promise<void> {
  const imgs = [...root.querySelectorAll('img')];
  if (!imgs.length) return;
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) {
            resolve();
            return;
          }
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          window.setTimeout(done, timeoutMs);
        }),
    ),
  );
}

async function waitForPdfPaint(root: HTMLElement): Promise<void> {
  await waitForPdfImages(root);
  await yieldToMain();
  await yieldToMain();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('resize'));
  }
  await yieldToMain(160);
}

export function stampVisitChecklistPdfKeepTogether(root: HTMLElement): () => void {
  const added: HTMLElement[] = [];
  for (const selector of VCD_PDF_KEEP_SELECTORS) {
    for (const node of root.querySelectorAll(selector)) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.classList.contains(PDF_CARD_KEEP_TOGETHER_CLASS)) continue;
      node.classList.add(PDF_CARD_KEEP_TOGETHER_CLASS);
      added.push(node);
    }
  }
  return () => {
    for (const node of added) node.classList.remove(PDF_CARD_KEEP_TOGETHER_CLASS);
  };
}

export function prepareVisitChecklistPdfRoot(root: HTMLElement): () => void {
  const saved: SavedStyle[] = [];
  const attrs: SavedAttr[] = [];
  const hadCaptureClass = root.classList.contains(VCD_PDF_CAPTURE_CLASS);
  root.classList.add(VCD_PDF_CAPTURE_CLASS);

  saved.push(saveStyle(root));
  root.style.height = 'auto';
  root.style.maxHeight = 'none';
  root.style.overflow = 'visible';

  for (const node of root.querySelectorAll(`.${VCD_PDF_HIDE_CLASS}`)) {
    if (!(node instanceof HTMLElement)) continue;
    saved.push(saveStyle(node));
    node.style.display = 'none';
  }

  for (const node of root.querySelectorAll('details')) {
    if (!(node instanceof HTMLElement)) continue;
    attrs.push({ el: node, name: 'open', value: node.getAttribute('open') });
    node.setAttribute('open', '');
  }

  for (const selector of EXPAND_OVERFLOW_SELECTORS) {
    for (const node of root.querySelectorAll(selector)) {
      if (!(node instanceof HTMLElement)) continue;
      saved.push(saveStyle(node));
      const recharts =
        node.classList.contains('recharts-wrapper') ||
        node.classList.contains('recharts-responsive-container') ||
        node.classList.contains('recharts-surface');
      node.style.maxHeight = 'none';
      node.style.overflow = 'visible';
      if (!recharts) node.style.height = 'auto';
    }
  }

  for (const node of root.querySelectorAll('textarea')) {
    if (!(node instanceof HTMLElement)) continue;
    saved.push(saveStyle(node));
    const ta = node as HTMLTextAreaElement;
    node.style.height = `${Math.max(ta.offsetHeight, ta.scrollHeight)}px`;
    node.style.overflow = 'visible';
    node.style.resize = 'none';
  }

  const unstamp = stampVisitChecklistPdfKeepTogether(root);

  return () => {
    unstamp();
    for (const { el, name, value } of attrs) {
      if (value == null) el.removeAttribute(name);
      else el.setAttribute(name, value);
    }
    restoreAll(saved);
    if (!hadCaptureClass) root.classList.remove(VCD_PDF_CAPTURE_CLASS);
  };
}

export function prepareVisitChecklistPdfClone(clonedRoot: HTMLElement): void {
  clonedRoot.classList.add(VCD_PDF_CAPTURE_CLASS);
  clonedRoot.style.height = 'auto';
  clonedRoot.style.maxHeight = 'none';
  clonedRoot.style.overflow = 'visible';
  clonedRoot.style.color = '#1a1512';
  clonedRoot.style.background = '#ffffff';

  clonedRoot.querySelectorAll(`.${VCD_PDF_HIDE_CLASS}`).forEach((node) => {
    if (node instanceof HTMLElement) node.style.display = 'none';
  });
  clonedRoot.querySelectorAll('details').forEach((node) => {
    if (node instanceof HTMLElement) node.setAttribute('open', '');
  });

  const flatten = clonedRoot.querySelectorAll('.glass-surface, .card, .vcd-chart, .vcd-visit, .vcd-draft');
  for (const el of flatten) {
    if (!(el instanceof HTMLElement)) continue;
    el.style.background = el.style.background || '#ffffff';
    el.style.backdropFilter = 'none';
    (el.style as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter = 'none';
    el.style.boxShadow = 'none';
    el.style.color = el.style.color || '#1a1512';
  }

  for (const svg of clonedRoot.querySelectorAll('svg')) {
    if (!(svg instanceof SVGElement)) continue;
    svg.setAttribute('overflow', 'visible');
    svg.setAttribute('shape-rendering', 'geometricPrecision');
    svg.style.overflow = 'visible';
  }

  boostVisitChecklistPdfChartInk(clonedRoot);

  // Cross-origin photos are stripped in captureElementToPdfA4 onclone (shared).
  // Here only ensure remaining same-origin imgs stay visible for the snapshot.
  clonedRoot.querySelectorAll('img').forEach((node) => {
    if (!(node instanceof HTMLImageElement)) return;
    node.style.display = 'block';
    node.style.visibility = 'visible';
    node.style.opacity = '1';
    node.removeAttribute('hidden');
  });

  stampVisitChecklistPdfKeepTogether(clonedRoot);
}

export async function downloadVisitChecklistPdf(el: HTMLElement, fileName: string): Promise<void> {
  if (!el || !(el instanceof HTMLElement)) {
    throw new Error('Не удалось найти область для PDF — обновите страницу и попробуйте снова.');
  }
  const restore = prepareVisitChecklistPdfRoot(el);
  try {
    el.scrollIntoView({ block: 'start', behavior: 'auto' });
    await waitForPdfPaint(el);
    const dims = {
      w: Math.max(el.scrollWidth, el.offsetWidth, 1),
      h: Math.max(el.scrollHeight, el.offsetHeight, 1),
    };
    if (dims.w < 8 || dims.h < 8) {
      throw new Error('Не удалось собрать PDF: карточка ещё не отрисовалась. Подождите и повторите.');
    }
    const blob = await captureElementToPdfA4Blob(el, {
      scale: 2,
      keepTogetherClass: PDF_CARD_KEEP_TOGETHER_CLASS,
      imageFormat: 'PNG',
      html2canvas: {
        onclone: (_doc, clonedRoot) => {
          if (clonedRoot instanceof HTMLElement) prepareVisitChecklistPdfClone(clonedRoot);
        },
      },
    });
    downloadPdfBlobAsFile(blob, fileName);
  } catch (err) {
    throw humanizeHtml2CanvasPdfError(err);
  } finally {
    restore();
  }
}

/* ───────────── PDF «Отчёт по уроку» и «Сводка по педагогу» (ТЗ 10.12.2026) ─────────────
 * Векторный PDF (jsPDF), вариант 1 «графит с бордовым акцентом». Без зелёного, жёлтого и оранжевого:
 * все цвета только из REPORT_PDF_COLORS. Шрифт Lato: основной текст Light, заголовки Medium.
 */

/** Единственная палитра отчётов. */
export const REPORT_PDF_COLORS = {
  text: '#262626',
  muted: '#6B6B6B',
  heading: '#333333',
  blockName: '#1A1A1A',
  accent: '#7A0019',
  rule: '#D9D9D9',
  tableHead: '#595959',
  tableRule: '#E3C9CE',
  plain: '#595959',
  midInk: '#A8394B',
  midBorder: '#C98C97',
  midBg: '#FBF4F5',
  strongInk: '#7A0019',
  strongBorder: '#7A0019',
  strongBg: '#F3E1E4',
  boxBorder: '#BFBFBF',
  white: '#FFFFFF',
} as const;

export const REPORT_PDF_SCHOOL = 'Гимназия им. Е.М. Примакова';

/**
 * Логотип гимназии для шапки (data:image/png;base64,…). Пустая строка: вместо логотипа название гимназии текстом.
 * Логотип вписывается в высоту REPORT_PDF_LOGO_HEIGHT с сохранением пропорций.
 */
// Логотип гимназии от Иры (10.12.2026), PNG 552×150 на белом фоне.
export const REPORT_PDF_LOGO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAigAAACWCAMAAADDjIObAAAAkFBMVEX///////79//7//v/+/v/+/v7+/v3//f79/v39/f3+/fv+/Pz8/Pz4+Pjr6urX1dXFwcKsoqKBgYFyZmdOTk5MREVDQ0NCQkJAQkFBQUNBQUFBQT8/QUDuHyjvHSbtHSftHSbtHSTvGiXUIChAQEFAQEBAQD9APz8/Pz89PT06Ojo4ODg3Nzc1NTU0NDQyMjKtBpk+AAAwBklEQVR42u2dCXubOpeAaRwlJWEHi5Yb27ETWsAs///fjc7RgsDCxo77PXNv0cwzc+PaLOLl6OyyrDuOZ/JgBZvNR/jifH/49m1lPT48WstYxmg8Ptqv4f6w3x9C68lCUBZOlnE6Hhwr3G82283hw7OeFlCWMTFerGC/2+33+80+sF7hk2/flllZxnisiPtx2L0DKGztEaAspCxjrKHYVng4vL+/c1Bevi2gLMMwvn3/7m0Oh+0AlGUs42QwTRYwgYGgPCxTsgzDeHrwPg773QLKMs6PVys4bDVQnAWUZZhMHsvdMFDeF1CWcW48v37zmV0sQQE/yqNFbMdepmYZA9v49SE8KFK2e996sjgkZJmcZfTju+XBysNB2R02nrWyLdcPAnchZRkD2zjYbyQom8PGfXQsP66aY+xZy/KzjN44fvk4bPY9KM+MnPSYUtrFtrPIlGVIXZatPNv3LRvC6Hn87iVlmmd5WvpM3CxjGTherPCwAS1WgvJgRR3N2UjbcAFlGWKsrNfN4b0HhVnHblL9/GSg0GYBZRliPNiW/yHCPGD07JnR49HyB0gU2kaLNrsMAQpmtu22KiS4ca2gfssXUJYx1FBWLoNDA4WpKGH3Q4CyLD3LUKqsv99Lk+d9K3RZAUonQVmM5L9+PIHNs99td+hH2R72zCKO6wEoNlt+7AWVv3yQp4/Dfrs77NDftj9wXZbrKGkdMFAYJo6zCJW/fKC3jYEibZ7D5pXpsj84KHnpgzjxoziOvIWUv3q84sqzfdeSUUCX/QWYZMXag0BQ0R6rLvHIQspfOx4fVy/M5tkiKLstd7dZcZ1xUKrEJVZQlTRNe712GX+jE8W2PAgIHoS7bb8DFSUp//nn1y9QUWKL/VWlOf/vRaL8rWO1gmTZzU4mt+3fwd3mV79/MVK4v42tQ1RKl4WUv1eiQJnG7qBAESpK9vsfNHoa9lfUZAhKmSzq7F9s8zx6H/s+XZaBAipK+6PIuRQJLDeuFlCWwcs0elD2Hz4oJW/FGxo9lCksawHNAsrfPF6sDea2vesRwSPjBJIM0iqGv1IJyqKj/L3K7DdvgzlL77oXpaWfMHLagC7bclBSocwSx1myI//GlYc7ZXfCL7sPrFVcpwKUDnTZWoBSxysGyFLF8ReOx4cnbLI0Slpal//kn59Klz1SDkoDqSnE8oJwqeL420B5ttyPw2YD7XOkigKBnn9+/QJ3GzrwGTZZn5rCjOl123XJUsXxd2kor5Z/2Ox2Giiw1rT0n39+ZFlGq9hWuqxInw2bMs1oF5El6+CqQXD8ay8fvG2b7bYH5d0Hv0n69vaWM1A0vyyTL01gWX5VIDfZZZFiO2eHmLTx39PH0c5H1K/m3KS6EOMRJs5LLl+YM/MqiHZm2zG+YKZLvDgLo7PY56b5qxLlweUBQWXzfLiWnxY8IJjRmsmXuOMrT14UDKKEKyw8TeV/8ib+PzjCV4bNp8l2Pc9zXQ6YfYM8uoTin72Lpwd/v91sN0PjuAGZ8fnJ1p4MnW9CoFRMMfHLdHYqbRCeHT4+Qbf/2zgZxLKD8ReYPi1/FDgXxTmx/OEph0cIjbkTgy9MoOYE2lVMYQLuBD+IojjBEUeh78LbPzpbf6gp1uVNBKengvRDy/V844Tfx0f6+shWno20eraHDTeOKTN5fuUZOk78Ki+kdcxuSJjKl1MOCBNFTOudGg0egD2PjP/dmg/IvhA3+IW6U+UAtuWr40SXQLEZ+OrL8hRM81IXZ6yE1E8RGBdZm/TfaHzzOgw8+GFcNG1dVVVZlFXddkUS+dbw+7acq6aLTUcixI1Kca7ENpzEC6JkXTWm+Q7uYXWsVszm2StQeBsDLyneAJRfGXe3dWmhCjfYpNOZEoWBUtGUTo5KgJLk/O/adEBCvKQTP6h1UHJ5mPbCRLAjrCv+1XV/CgZKKQ6QT4Eiv1BOgGJFjbyIJjJOBmASpV2FF5uyFy9L2YRkZVcwVHTA2bFqMSvG4hjHibpMfCG2DSdJ2rYq8oymaSqmPOWDVv7XQXl8fILCLw0UJlJerKChEpSah44LxQbc0HxQavFL00hrCQo3vs0HtKGyVZx+IFFKeZgqds/KFHwG2VgKMlCqVKV6ToCSq7CobRR14srFomx6HF5UNuwBp7CIZ6D04Uhp3hShTgq7SO791t6GocXRiatNjyNQbHaSrAOoxcUwVRKGmuY7gAI5S1ByrIPCjeNf/P7zFLRXufRkJRaaSlAuKbNMnIplah4opqXHVkvdFCj5BZFiE48W2QVQbCMoFerzbP01nsDprUFwRRpmg9hBwjCReGiDXUreRZp2hdJJ+jTJ6bV461Ku/yNQ2HUmXZEOjz6Y5juAsnp+BJtHkyiHHZKRclAoqihlxvHE2LGXFvxCsuMVoGTp6aDHy6DAwlNl50HBXE1yTqB09EZQCgSFTkgUEh/T/nGc5v6xW6NoIUoxggtCL1uYdqVU4EugxG1aGEFh90HZq1vIk/TjrhLFfvT3B23pwcgxs2t+SgcbV0r4NbLJ0KY3Ly5dgAZKWRlGdxkUkMjqrZ0A5bxazb5ZwCzeHRS4BP3dNRzFJvzpwzGYYlLVTVODusJBKfTrPgsKu9Y2K4ygsKtYlzz7EEjMSzXT5V1BwRbEA1AwuU29gUxqKKUEHxSElfl7DHkqZB4oWZHEhpEEPHA0DYrO5TQooCBMihQUKH8GFMFwdgZzWPXYN5gG2lRsDsBGTpsKlImMCYGSqus+BwqI1TI3gkJsNxbGBVvi6jpP+nHXpQfiPJB2r0DZQYlglWE8UCQtKY0N1mElJGakzypQ4OZdx7FHA+XuOVDYNCQzQMHIgj0pUCr1MO+79Lj8urNS/D/DAsgff0rrOkHnCfyKGcswKwyUYnBD06AA62lhBMXWTNKaRgF49MQIxJJ9F1Bg15WtBsoOV55/yoKDwgwKpw/0sJtD/SXrfSrWfFDIhMP0HCi2ri6eAQWAnhApNolralqkrgDFqMyqiSmSpJhSZ8EyL+nxGAcuB59wDyObQwAl71+2M6CAPp8VRlBg8qpM6gX+4Gf+KSir1fPr6/MtoDxDhsH2XXSr5h25kFEOCprDfaAHNVuhyqL6Yl8BijMRDzsDCtDAtegLoORpN3ExOMloMN4KypR5DLY/5RfFO1OBOmsbzp+WcYBOeyLjMWxOa6bTwpNXPo5pUAiBl1MzdzVQGK3i6bCzOxB5ImI4xAQKQvJ0y8rjfez7lCVe+fUkcpZEOMdVqv1ARcHkfOcKUOxJZ8sUKGxK44a/tJdAyQvzw7aIwy//7qCwf80Q4LQL+MPCddrAk+c71jDOTmw7rlJ49n3Xs2lQHNEiLTNIlF5PAoPUJbq5bQDlyXr1A896fr5l5dns+iTId95oqXgTOUuQIcvVsd7d1oMS/GFQcOFhk1PQpLgEitlNBTTw6f8DoAhJy/Dw+NHNxhexrJMfowcGQMkugwJ3ysQPGARcGdFAIUoTAJ+5Qy6B8uh9fOw/Aut1daVb9uUJAscaJ9g/p015zpLw2CvzNCs1FYUN/6ql52pQwAsB7yybGOm0NIFScI4zo6OayOstyvuCoh4R1lHy20zhvTJFe4iRX5QoKvY0BQqYNcxKYgtVEpX5CShy7pjsJ5dBActle/gIrafrdmJ6/uZ/bLc6KPvgcRW3mQSl0dJlhYqS5dzzN6dm8GuggBqa8o9Fe0oTKGWSlFK3NiicoXDep0lxV1DgUauLFi9TRuuZ4Td0N3NQLkkUNGsg3aOLhBNfAwXXP6HO++MgowEUUEgPuw0j5fUqUl7xlz0pu/0Hb4vy69fv32LRdZVxzJ1vNRUewBlVyF8CBcQz6POw/glVxQBKVsWhOMfpU0L/Q5ohRVGT3hcUfkD2onsWlD1lZ4y7aed/v35PgALBTzS96NGXvxmAogT8HFA+sDX5O64+1waOd3s9ZwlXHrgcAAUV6eDYWxZcReGg0C66mI3yFVDwIWdCMxKHMYFSJr5YA05jgzbeDK5eAV+97gWKTbyMswGNEOVDNquzRlDiNh0KgilQ7BieR0abWKqHQ1BEQCUbBzaNoGz20FFrv4EMgadrBApTZd91UJjNQ8TbK6VqpBwZBVdRRPSJXtZlvwSKI6KpkBAjLBcjKEXqCgsRiLLHAqWAhRKkn1rG7gPKQCRAUjGdl6IjEt6CI+q/WFx3zuEmRQ9bp3wiv2DSUdjjIDNAOfA2fRCoef4+ezcm8owFgn2dBqairIu33/mb1A9745inMPVRytz/k0sPj26gOYOVz5PKbJF5DvfensQGbR6L4D3a7wqKUmV55WSv2YJUm6JDJryyLwQJDwUPLscACvfdg0ABz0R0svRY4EVPldVzWUc5bHcbdK/CZsVzZcqz5W8g9x6TC/o4T01zBsqbJKPqg/mRiAKhijKn/8XtoPCgcSHYcM6B8sNnemUqf2+P0gvQAw/K1V1BAZGQac/HUcvCHHXWj4oS7XVwfpyN9XDfPQ/i2yZQpI8FJCtbe8gFUIL9freDdMYdJAm8WLOs5Adox7UT3bhAHu226G1rf+RconD/mlp5MNADGhxfeeoZetvtoMhZwXCfdRaU1IP+lelpbBBnGW00pghcAIWcxKEgEuVXE4lLtgqUcsZUIHmyd7MbiBGGcdYUfTKpfWbpAeMIiYIYgmsCBW6Cv7op7JYDCf7y6m1DrMfbMJsHpMP7dv/hPr3M2tP6aeVt9u/v/dKDK49PVUYa0wAt0mce6SYQVHHMWI1vBkVhwDP9L4EiH/lApEB6QcnrCOCtvyBRzK/+BChEeiHZ03G4ABSXiOVyxHSPWVfjaLq6EI8WK6POJC6hWAVQED/HuPSA51mSkgTuhViPhenRsIxsN3u2+MxSUyCp+n3/PqhNhzjPTyTl92+epURV5Pio5aKw66pmyNhbQQEnE6pGTNeH1J6LEkWEXTA2aA8N2CyFD8+DUsQTozCDoqxbpT+rTMXR8qfdYwE5RZAykvKspbS8lOHmiCTQFCWlcemBuzjy4+W0rJMoDHw5wvIUFP9jJ0A5bD/YWvU4zzbeD0DZ7v0VE+I/i94p3idqCseSTH1IZ/VJuRUUW7lQwNycA4pfGnz8/B0Xsu8cKPmRv+zjUeUTEkWq+ColB2RMmU+qswQzGbWBntZQ7+98CgraUpnQ523LDIqwv0RyW9XUx2NVVUcY1Wk+ygsWD6NGugMb+fHZsi4tP09gG7N1RxnHPMPgF0QpUZmFy+vdsjhZ8oHlUGg6w7V0IyjgbyzyQr6el0EhUmfIcs0vIRSXIkEpcxYUnqV4mqxpBsURDOrpj8QSbgVjKIFIl1wPSlpF1sAPPQYFffdZH6afAMWy7ajLUz3ZUtxJdgqKy/dkAoWUKbWH8AHcbuc5+QbONviN6n8vvW2f4Gx7e/uBK08ib0+my4q/ZjoMbgIFgsaQf4EOP/bOkfPmMQfF47qVig2qemm5OpwFJT9NSR68/0NQ+oT53pfE7KCTeNRZUBgpsY7UCSiOSEnKyjWq6FOgEELC45HOSq52HqD7pwBlC8bLpa2tV+hsY4uVAmXHs6qb9PMNQUmb2NIS4FNciPpU6Tkqyo2g8BkqQKbgHc4ApZ9F+Uzl6qAs0AsSBV9BQ668ARS84HGfMnUXxuZlWLuUypdeVG3QqtIWnzEovT7fSjlrBgXcOEHc1FmWXwSF2TmyZRI89/2H9/CyWp0zkp+emYaywxYGB5VV/cJE6o88f9OsYRU55vU9KsVgXiu3m0DBtw8SRKVeOGPpEU5Ykf9tC3/dQN08C0o5MYygSA1qaAurzBBjLYHl5TVXhOqurTLBTHYmuRpycTAvit/QGVDgn5wg5tkx+VlQUD7sJCdbKDN/fV5dSEQ5gPhRkZ4t2jw9GD+KRM+WzeB59IUT9BjPad9wEyg24foGuPRsMhMUEdaRLi9ClKtUemvPWj3JxDCBAqZwjX7VTPeuOURExcBkPp0bJ1COlCg51lx8pZqNNAJFxgjQkUYugILH8GMu0TAXfwKU59cH0DiEWnpAF+vrw+Tq8/jw/IA+lF0f5tkePnQwcr7yVLSvWiF6Jda8rZ5uAQWcTDTTE1VngaLqf7I6du3eWlW1YWf9KIHb5yRrI4DA1hgUW7pXkGRbph7aRMXByguJOm7AdDBOykRQ0Obp+2Dz6plNk6CAfh1z7ZWtaF3FhGFRSKVIB+UZNz3o0wW2H8EZG/kRnbK4L48WOIZK0r6uT3Ruo8b4IHuIsxK7bwGFZwbwviyyVdwMUPowHUwte2jYcgHfbnIZlCmH29EIipgWnBN9hDyyblRn2bPXO6mEZSFCq7Epudq20TMEyQWxaxPrskQJaCNz8RPhSzH4UZ6fn6CZvZbTCJ1iX63VhOVjP/q7g9jjeLfjaO2Fg143cnoBA3MpmxLPbyJ6AyguzBdqeokns5FngaIqOzAiK2NS/eJwyYVPToZDeA7iEBTSm4JF4A1GwB/+RQWOMA7Co9Cdi35l6UFxMAMOj+Vra9O0juKXJZXeL3faM/v8/OyIXYv5OvKOGQfPLy/cFB65VFY2L+bZ7TSv7Mb95q2hp/nbGz8fkQafSm4rVfJsPW83yhtAsSBCgbEkZXnOA6VPSAejla8CVMuLvykoKF4UHRSnzw3NkmTN/lcMptKoDK9LGRhE+pL7pWWooyixOggGTYCCyy7tk8ucyVjP8/PKefTVvkzvQqG1XjkhY1BwndqhzTNuLftbgtIOvG3poD/X7I2QrwcFF/qcB3z7d3gWKCrhPu0i8T7qzq/bosenyiyx+/AXagL9KDWFjlzKXAoEKI1y/GigiPwwKvX586Bg7LpQVdj2dPR49bx6eHj9UCJlC1sDMlJWtvX4CKCMOPE/3oec7LY7/5v0VuTcyaN52/hMaRXZ1J+V8neDREEaUXqTa0FRT75M2CLJ0wv6oNudQMFSo0J305n8XDOqsn2ai7DiydIT45WJ5DBdNzKDYss0Cx5ltq2zoKzA4N2+9/op5Lu5j68Pj6cKCvSpxiaQewXW4UMx3qfHdn36Paw8fYcHETP9A6C4GITMBqG1uaDg6VCSFCV3PunP626gRB3NL4zLaaJK0wFQhsos/JhHhIcr/LRnVrkt9DK4SVCwT/luYMhAqvTrWKF9QksaPCj9Lgm77QFVWQrONsiWxThPX4qZDss2Zm8DdiUoaRtwOOkgo/4KUODJog6Yn8zzfUAhfbJ5ZuohlfUv1iVQ1oVZorCb9JGTgVg9E+tR6KKz/xIo4ENDC7kP8u3RN/L6opGyYuuOy524sI2TAoWpvgQ3JeWgcJtnXeidaqx+5ZmVYnADKHkV4LuR5YMc5dmg9KlKfCEYHOU+oCiPL/usbZp2NDpxRE0Vt3kfPsOxs0yfGQ2UEPye2bj4YzJ6LPJ1ubPfPpvhht76Fwj47HQTGWwZ9oS1quTnV9wTjod39u/D7PtObkoqC7+GtvJ6EB8k9wclK2l0outfCYqfK/1hlGx2J4kiM7myMo4MIxaLqAorExGNmarX0FIrBChZGcFUi3yrS6CgD1paxrFtW5dAeXhY2Q9gzLy/D3KR9qGHVtE3kDuvkLnCvgPxoHfNPN5u/Ef2MH4UA91V88MOV54mmtlG4UqJUtCELxmxO8wnmwuK3nYnLQaC+z6gaAVX0DjGlBPH3aPQ94GHH8I4Cixr5NQnzjMv/8uobFulQGFWNyboj0s/zKA4qj9dVmTDaLQpw42B8rh6tvy+LQGXKdsNEyqAinQehxvses9B0VoQv66C6k2q7SLfvugTGgY5kXMKNW5berC/VDp+bleAAl0mxGWjCU/uDIpyoqD7/rTfiy0sx0wLhFd1HXnDDsQQYuAJjIDzSEcRJfknLV/sqZzZ1NjIxwgKD+ussPxiKFEgMf/wEfqe8/Ds+iFkKu3A1b9716yejfDKfma9m2RQcjxceS53WroZFExxHavKV4DSxwYxX0m/ynuAgqpsekaflysKFikQXgcAXU8pvKyEdxLCjuNBKXLU1cRooPCstnjUCN0ECrqjeXcscEg79gxQ2PLz9OjvT0EBVPh/7A64z9d2BArY0SuIQX1+Zp+yPLH314tUlI7OdyfdCgpaxrqT6WpQuJNSxGUHT/IeoKALITtToa/K0nh9HC9iY38UbRL6er2G6NDDJIp/Cor5BCZQuIQTYYYZ5RoPQqF9emEayEErOt9tYDcEJkMOMBgi+wEoA1WW5qopCkSKKy1MHVhaH9Ar9si+AZQUfEaj/lxXgIJmCbSI7pieY98flEjWOcfmjUVA2c1ysdeEywSHTFIq2ywOgyDwgyCMsy4XPb8MrbnyyXZ2J6AQPgnYjBQLjC6B0meZ+Oi+18XKlu/thb239oP4jhzMiAbV+YcCA9ugNKOVJ++b3c5uCXbD0mMojLkKFHj+MfSb90bdJu4Aii0zqKdflr5vMK9uOfISNJCURd01dVVWUK+BCXyDyOcQlLQPGp8BRRUr8EwyQi5WCio3ydPrx2G7GYCyg/1VdrIi0AAKZiwFLX0bBo4LvbmrSr8Xbd2sPwUKnHw8Q9eBAn+4rnOyocZdQBGN9Saqd/SKHx4KD6uK5tK3j5UaKWX/Iw34ivqnBWCTrUhPQNEaIp9WKJ4FxXqyoGvsbvM+MXaD+gzx0QdWaYBA+a2Vjqb6ymPLreKuWnluAcVQknklKDwN9WRl+Doow/ZG9tTdiMRrDLhbQdJlVE9N1CJD9KhxMgDFmNFyAgoWqWRTHovzoDySZ/CT6KDwilHuNul3+dIFyua75R+zNwkKKAkkbrJBhgHNU63tkv2nQDkptb4FFPPONl8Hxen3FZneqUg12OH97ywvKpqMZiegpDTvEmMWvqg0JhdBsR2pOKYGQ/Q8KNYLZBtsxqCIPHsjKNu9L3Jlf3P3PeT9+FlxUpuutRO/Yunh7oJzCSwYH+NZPLRae8Q2gsIP0+qgFMpRP+eCRJytHYBCVfLQpJu9z8rEAAEvyZtuqY4WNFWWL+57UTRlSkWZjczEL7o8dEceetGjKM2ayf7Hmdy8TzV/gQ9yQ3miaP2Gk2+6PecFXWq795kDbGPi/yp/c3EiKwL7lQfNrlhZhXP652izFre400PenQelgmyOouiywFiP6SR1gUnxw0JAngRSzASlLfAIOij8qGVZTYFSi0wTTNhm6gcko5ZF1YXTQhUUmbLArwHChG+RUnfHMpflWVnV1Ccb9gCGvJlsZV7c4QtYLlA0Ma+LLyp+9W0RmlYqMUFFbtxK6OXBZ+bwfFB4CmT3jwQF9DSwgXJtjxNcCzXXtX0FKBlmgCXFeVAo/1bsm3c7cWLKs+JLHRQqMstmgpLiEQodFHHUZD0FijxFGoBwCGW2fnhu002bhOJrJZ4LpIobRHHCzB7cnepYJBE44E78aaI9eRxYpj3N2BfE+SkDhRCXzS0fkSk7SLv6zHR7q0FO5DyBAkbf79+i1wWsNHpmiuhll2Vz+5oPRp9Qem5q5XesCZps7TDqOK78yLnqSlzDETxzUoA9+kL/x4UZcIc3zR06ahu3AHudn5Z0aLNg7t3cX87gL3di2s7f3up1NUyzvgRKgM62z09zXAeTtXgdQn5B37/DIP+LfZTvsL2ePfcuiJZOPTiAQ24+vMF5c8uuk6sVtnq8QqA8MV2S/kTn/W/09JA+Vi+aXaAeOM61m/dU1JjzresOM+fIhkMMPvvOx7wfkblnNH6RyIINe2LhunYWmP7Dy4omgbPPHHG1en5y54oU3GgSBMrPnz8FKI3e/F7W8zQSlGtXnmX8Px6PDjZ7nCdQPtzvUBnw48ePPplO23JrXN5Duz+58izjfwvKw9PqYx4pUqBkEhRMjg1621huAKY0lntseLmM/x/j2xOWDc7TUEQFpwKl9PW6FfSok1jlRKbHxF0tM/zfGbJ045IP5R2csh1lmGQy1VNvms17AYjdRq6N8yzj3yBUXrRqsDMCJfy28n+8ISeZyjzR6laG+zrNKWxaxr9NpIgNm84vPB75Ftf07e1N22na0yJY+WDThInOH8v4ly8+H+cXn93ug4mP4Ej/yXNz73uuygaVImdmV5Rl/JvGExaiD3OYBgn6zDR+tj3wuQ42hR1km/G+kP1G7qlvfV+m9r81Vk/Yg2kKlB00evuOqfc/h2EdPW4MqqxyyuZzduhZxr9QpGAt+hQohw9m8QTHn5+fPz975xrRtxkW4KgErXRZef6LEuXh1YIcJlPCwX6P/VBWsMx85mIvbG7i9L1z5P5fKh44v5J0Gf8eTFbW4yO2kkU9ZbQAwRZQ4curE0P34VxriUK0FilCldW6urXRIlD+k6DwDoCgp4xAgTboL9iR//MTN5nUBEo2aNds6V7aKlhA+e+RYj3y5o9Meoxsnx3UI7uY6v+jB0UKlExPMCDa3sJpNZ0ouox/6+BtlqB9QfCxH0mUzXYfAifNsEkQCpQ6LQb1gZEeHwytG9xtkDNx8gmZ+jc+bHs61ZCM6sLJxfONz3r5mNpxifFEpwfrvzB18Sef2+MrJeOvDO+F2KZkljNTYTrkeEBDrhUbTKYEvH9BX428/wgJVNOL6gyuyqK8AIFS6Lax7lQB1fYeflly9s+Jj+591puGY3/hpr56zRoyk0+BXP98HiUo0Dlnsz9giTruJndgdrH1bIX1249CAwXadPC9Cka5sr3zLbbI1UsPsTzf953xJ6IPR/9fwzH1ufi3wRgbYvDvpw+KXHVM7bie9kGfDj0+mDg8NkTxTScixDm5VjgoGV+Glt1q4wd91q0X8IRbZ5ArqV0xZuKe3tmMTDPsr/NifWdCRYw9Eyfug+VG7Y+f+S+lyKJFM5AfMhk/G9QLXv8SssVrUJxkW35SdLElthUpCtMW5WUxlR8F9R8o9ESdRT4KZ4PmVdSGY/q0bGPL2PQdr2PUB7TgRSm2Fct/SpMYCiyIuIg2HvbaKDOx4YOTHE/KgHkNx+BaoYdbVaZajBXa5BbdoJ8tuwy5sYYVREnV1HVzTGNsoSF/Frfy3aYJ/AsZ3Vk2J9UMQFm9MvniBuFm8/HxsQkDl61KftwwPfZXDwrsRWZrDc1lMn6ju/dvyYEEUFLN/QJdKWrRtwpPWMejygTckmCypxPBDoTHo9iooq5OQWlpdfKgbBK1k1tRYQVe0eg7gBUikw9PV/BObVXZFpGYg/h4jAfwlyWPg/FatZNnY8NOR7QL9F2dmS0xyNqAMqP0qHf/LHLYmoLvyBLXdV5Ux/pYFWW7Dm11dmaWlo2YjKpbh4Ped1CLVszzfj0QJ4DGHN9cTwgnywuLI/0EeaIsnhwsYW2bI2AHy74yXde9IcFgDAra5KkCpaHQRnC0XW9Q03OgHNm7rQ3DZn8n2/o5ENlMj9OgtBkddGKjWatAyRPenC2p8rSLxd4/Oii4U1cqt5DB6tdxNgZubzgABfTBoqi05pEISt33ioPaqsTjtfEBrWnZJNA1LinalIlkNaVxXSSifdy6oYV+6zgZxYzm0diHib3DTGb2jSG9MGnKn781TEQ+Ema6DQXKsS8szTP/DqDgtlyFBkqalqrVshI5ZZq206BUZUzOnA9CDvoWlJbYUew8KMWg3aebFI0E5ViJPrBekBxBVnwfg+Lg9j06KOMCWt4rXQcFylmLJCnqwUcaKPgWcfkCmLPHHQe8msePKJNZsXRV9BdIvLAcZAxhrmKCQnsGKCsojKxipgR5UIEU0+5If3J5kkvffRfJvQr0OlJt8x6uw1hfBYW3Q0oyTaKU6bjzGHvSJT0PijN5LQ7/+VAgYZP88gIonurI5thekrcaKPxjCypfRYMkHRRYI4r1OutByUo6LGrB7jrlEJSobqKo03r1D0AB78VabJwH+lVahS7qtHBSPz6u1Ua4cCnKOA7rQW01uzAa0vxyV4EHRW/dHildp3Vbl4AJ5yRXnDiO3Jxeee8J8Ys0y76kygpQVC8RaFh0jONKkygJbERKBs36yizJzoByvARKngzbBaIUT5O8Pg9Kv5RA0Xw7lijsKJC8wx9eXCmFB7uoVRG7ZAnKcZ0Ulf4WwwMo2Yedtg2Et87aIOg0AYBrrtBRoPkk9KHBvnFO3MHyIW1f2wFiVQ9avBRpQbtwZnkjbLbZxbMlrp4begE8Kc1/5b9Tmr6hHOmXnRzEGOz6kefaHnqwgY0mYqDDASFfBQXbRpS+Bkpdh/FRh4J9vznGYV2fUWYvgNKyN5V9h+hLdVMlYXW8GhRia5IdgSu5rNJAgTssE59qymwasqVLbw3sxmXHLqrRmhSHTZ647Hj1oGZegIJoi+6h2DYOomx6x1AfnggHRwMF5W1/ubCCsosK22J2MNcBmUQzpoJAffGnFuDJs7SLgBO+53i/y4rN96rJvphUrYMCCw+YiGx2JCjHLvRbbQsMdtYia/yw+woobeTpsh93G+yCoK2+CIp8KoRooIC0yJrAKzRQjuwGij7eAaBmay+uer2dqbIldlBs+u9poKDKL1pf2FDfy+SOM5pV2aJlBEp/ubBtKoWtL2jezH56MH+FVFV/6Y77EjegCCg0xcx6AeJjSmT25QQDHRSQIGWMr5EChb1QsMiSvuEd06fY/H0FFPbbaPAAorZMnKD+E6DAuw+Kr6+DUgUuU3Lkw8GvwH32oKBOD0Lbz1U/Yg0UXAFEdxHotQE63cARz96nSsbydRkCS4+CAq4SFx2Y0rkuW8LwyivKk6hRO+F+e9qs4TqDFHajUKDARbJXuyeHNrcmGGig2LjvEla860sPk1yqkwb2QCp9cgmUvhWwGRToSiztRLbcp/D2hV8GhT/xCHYKVqDAUgn+tREoYAdJywt9gAzbASj84QnibB0UdmtMQclksz9YedanUTYmkSr+vsARREkzk1DMhPfUfRfAHdOs6muKJ8Aj2vyA7NffApQspcca7fGwLKi24Qw4ZW3sk6lETOl/GRRceHC3v7jQQYGkXPn6M72t4hL5PCjnRSfvipsLr5t4KOzzL4ICymw7Umbx4YIPys8GoICXRLxc2EsbCrp7ULgqK/bZTKlPbAUKBGLZk6qqXMw4SpfS0HK2Fk4WTaK4YVkpd5fN55V73a4pBLYtNyqaQu4rT9OyPcZwWW7UZam+KRHfsK3Wt0ONLJt8ERSx8NjwMvRLD+h83lp0loKpghfxAijCA4ZjvCI64rdsclqxTz2T8rCS3qKj4Ol669NPCrFhhwAFnT7YT9bPNT8Kei9ryl9jcd9EAwWohcdM4ExZozZNAFU/BsdZlSWBkCHY0nhtuM2WSku9THjblSip06TfLsYTmrI623xSLD+iXdvUVXVsujqJArjAIOl09UTs0eAmx2EGk/NFUHAa0GnnjEBxUTTD6y/We/cCKLRoW3S01105AYqLe2L5uAUKCin3K6CI9zVIyrVY0AQoDn9rmcHqF0NQHBu+YtvcmYHmjiZRuMnKKWoKERvBGcqbrmkLCq2aiALl9DFzdxEHhdHV8VFmsWr3BXikGGQjsPZele3MFBXLC6I4TuI4Crmfz48qdL/2oEDYhwyqAyGDySZfA8WBjsYtLrVjUBxpdQr0iXMBlDRXsTs6AYpjOyj7bVT9c598AZRCuvDrLGMWIopWDgroD2iyGUCx/BLtEhtdR9AbWYHigD+GLU9o3oBWKn0nkA1Ek3VSHtOWmaJERVUvgJJDX7iU6bwtTaSMBR+f8Ad8J7B+XvUAufLnuGKTE8IkTFNkxQAUTIBkCmY26HDufBUUdt2gdBEDKDbuDORbaMaG0D7oLChM1PahddfgMqqxGWNQoYksvPHOzaA0WcnFV1W1RSSCcQgK1PdndYhmyhgUG1UjJmxAtHENT4Fio+fF5dq4q/RirsyGnuf58VH5I0Bbzk7eBx7H9OUqKCYjiGjdJj6fW79M28B2+XalbXptFwqiBJDrQ0v2gqrup4IKuEK9ZkM4274ICmiXb76YybFE4aKYSKP2EijVeWWW/xaEOu5/XFNY1r4ASlpUMPJ1HPoyvM9BYfdWoXFiAoVw1QtAiMRyxUGBw2MTeT6CLpXKjFRmQb2g4smiC6zyT3YHiJpTZRa1qGMiNELwCajYVdlc19eGXWQEnfuZ5sMoaXKqtcntwz6Eqbeaq4U/zK+B4lFai8jFCSjcKq58L0sb6UY4D8pZ81iC4jPoA3fNvU23g1KXSQDD97SEIf502MLDPWEGUDBoxbhnHIikEwkKj+mq7cNi6c0UoBCH8LWJW4L4aXuyLw179Jp5LHMhMcjAF3jGWtEr/Ul5rSfMJmFX103XtVVB04ndNbViwSsbEE+BQuB2CHcguSeggPeRiZSIPUr3mVwCpa4uO9y4d7Ot47DlvYMhRvFlh1vvRUdQxEppmUFBh3AdxioaoSSKGx8zqX+yUYmsdSlRpGeWe9zgYk6iVEOH27H3zNrc02PjMyyO6hx1cXXZONNTjz+YeZydUoLufNAQan0P3xsTUXRQqIv+J7k1kgEU9vozjSxvxDTdAxSMVIOGJ0P1t4NymrqMoICWylVOEyg8Dp5mKt1NgIK5MbJfLe98yyOuGiiQ4VILJRfTu0YOM9wQW6xHOij8T/Bl2EwJp9o5aHaMr/RwwGPgCuyJOCnQWA2qTNtfCLtEWl8BhT0Ef608y0ZQuHIm++X3oBDHngeKeow9KCKHqeLbE/ag2PYXXPj942iioMtK5RUzgAKxwErbwFmAwi1iz1WDLRLHyBpIFL51YSm0DbacwO6+9iAPCzuQEDKSKMKAhOthalB/DtfktZtBSlXRE1Ay2M9MJMnoGsqN+QUaKGUcHVW0YgIUyC7Q9DepZxjS2xEUYg8aafZf1EDh23fWyiRt7hDrUaAcIVtChVUmQGHnpH0xFAcFvLLwRugivk3B766DwilvcLVmimu3hjwyvnMcwTQDjHo6Q1AgEYItSaBBC5taS7Jm69fVGUXsihJ2bSNMyi4GwyqstCwUvlP1V2oPuI5C+42bzaCgnJZ+ZgkKm9PAN0qUkyvyA+9EouAr2kW2DJk0GFWxg4DcAZSa3VQdOw45AwrKyX77Aw4KuuQLnzgSdNh2EPcrdnRQuIzlh8Rsry7qn3uQVGu1I8Fg6fHiI9hQhDum1TmIw8XY9U/PY9NNVdfylKZVl0AKlcuMdk0/ybMi/1ovLlTLyqzXpGAmi1NQwH8YuNIZyZ1mzNiry5E846BoMtV1Hhhkx1o86IF+g8dUqTAIiht1beSOt8q6ARS2eFNfyyXLDKCwlyLoS0c4KDaG84g2bHQNudYQFMSDB/NAg2O6axL6TAlwvCCqSsw1IyNQHEjW5AQFHT0Ot3gJUNRc//isIG6bsshArS2qtk5wy1sf+z/q7vwu/FrPNgxK6Ds9IyhHCUpVG3RxUKePGB/v1uPdxgCUjGq51UkIboJqrewP/K3ack9b1mtu0VI63uPEFk4JHZS8kaBU5qUnFWaopSLUfVBwQDfR9Boey0VHAdHe9qARYd4j1bPwwWcQc5PNT6BOIIes8qQCn32kEo2ZCSWTzZOqzCGZFozIYdHECuT4Mb6hzhNgj5K0ghz/dRwFLqZdp7glt2bx1LHztd5+uPTU2k7VuItWq1IhtYQoWyto6VoJyqhIhGChTa0GlGsQl4tiqcFqoVJNyQ0gPxVBOc37j7pqBErVSVCa2gRKm3VaXAOTp1VdT90/bV0FjesuQO2hGsb45IyAqydvB3U9XdoJU9+Liq5Ez19RVHUSWM/yzth8VG3LTOC2qY8tjVy+H5Wp3qkKbnqC4JzlniRRxJF0fJev3kvLVAvrq6DA1iWDmKIbr2kkQKHULFEo5UtPe7r0RKluWiZ4gBA81yKpIEypwbSGnBsagw+jhqVnrKPkyQgUvm0MwUs0gBLRJB5VtSWZlCjrtVH/j9dpAFolXPJo6QtTOD/sCkMDLYfejdbJWtjIlh/FlL0hFRMr7LXuTd1Ys4K57xiPF3ujpv9enNDolkcI2rOl+fPZQ6FppqWl8GqfL/e5cGETkEFNqdxGRPzb1G8A3uBUQ+r3FlE7jBBUZsnFY8J3nFNlluHD/m1QXiF3LiFWf7H6GG/FQpx+r5OpTV345+IyRqT2/+YOn67cdwb+j+P5+F5bg5LS4VRwgoyX4BrvZNbbzmSJ67js9FFcNlWqbYvIddy7deK60W6yLWteHgyxrP99K6j7nXBy1zminad/r4k9p0id3O1yyYqJOqYBMQu7OxaZwZ1/F05O44n9J1OxRvk5MWhIZDTELJLp8/X/YJ1unGP+zaVLNN7UyX8ZvzF1POO/Dc5DoO/FSReLk7mYuuibA7vou6jqitk+9BST7MsGzzL+M4ORUqe6e03z3GN24tJfaRnKm19QQ3SQVtkiT5YxsBppPV54MloMt25exjLQ6TeIAgImaeQu/R+XMdJT3DDtyjTlG3ynRdUV0Flo4WQZJ84KL0rKpj5WVVUfC/TuLZutLOPUvuZ95CIIK0Uh5LU7izj5j47/AzpeAKXJMDAuAAAAAElFTkSuQmCC';
/** Около 12 мм, как в образцах. */
export const REPORT_PDF_LOGO_HEIGHT = 34;

/** Начертания Lato: файлы берутся из папки fonts сайта; если Light/Medium нет, их заменяют Regular/Bold. */
export type ReportPdfFontKey = 'light' | 'regular' | 'medium' | 'bold' | 'italic';
export const REPORT_PDF_FONT_FILES: Record<ReportPdfFontKey, string[]> = {
  light: ['Lato-Light.ttf', 'Lato-Regular.ttf'],
  regular: ['Lato-Regular.ttf'],
  medium: ['Lato-Medium.ttf', 'Lato-Bold.ttf'],
  bold: ['Lato-Bold.ttf'],
  italic: ['Lato-LightItalic.ttf', 'Lato-Italic.ttf', 'Lato-Light.ttf', 'Lato-Regular.ttf'],
};
export type ReportPdfAssets = {
  /** base64 TTF по начертаниям. Нужен хотя бы regular. */
  fonts: Partial<Record<ReportPdfFontKey, string>>;
  /** data:image/…;base64 логотипа и его пропорции (ширина / высота). */
  logo?: { dataUrl: string; ratio: number } | null;
};

function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 8192)));
  }
  return btoa(binary);
}

let reportAssetsPromise: Promise<ReportPdfAssets> | null = null;
/** Шрифты из /fonts сайта и логотип из REPORT_PDF_LOGO (один раз за сессию страницы). */
export function loadReportPdfAssets(): Promise<ReportPdfAssets> {
  if (reportAssetsPromise) return reportAssetsPromise;
  reportAssetsPromise = (async () => {
    const envBase =
      typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.BASE_URL === 'string'
        ? import.meta.env.BASE_URL
        : '/';
    const base = `${envBase || '/'}`.replace(/\/?$/, '/');
    const cache = new Map<string, Promise<string | null>>();
    const file = (name: string) => {
      if (!cache.has(name))
        cache.set(
          name,
          fetch(`${base}fonts/${name}`)
            .then(async (r) => (r.ok ? bufferToBase64(await r.arrayBuffer()) : null))
            .catch(() => null),
        );
      return cache.get(name)!;
    };
    const fonts: ReportPdfAssets['fonts'] = {};
    for (const key of Object.keys(REPORT_PDF_FONT_FILES) as ReportPdfFontKey[]) {
      for (const name of REPORT_PDF_FONT_FILES[key]) {
        const data = await file(name);
        if (data) {
          fonts[key] = data;
          break;
        }
      }
    }
    if (!fonts.regular) throw new Error('PDF: не удалось загрузить шрифт Lato (fonts/Lato-Regular.ttf).');
    let logo: ReportPdfAssets['logo'] = null;
    if (REPORT_PDF_LOGO) {
      const ratio = await new Promise<number>((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1);
        img.onerror = () => resolve(0);
        img.src = REPORT_PDF_LOGO;
      });
      if (ratio) logo = { dataUrl: REPORT_PDF_LOGO, ratio };
    }
    return { fonts, logo };
  })();
  reportAssetsPromise.catch(() => {
    reportAssetsPromise = null;
  });
  return reportAssetsPromise;
}

const FONT_NAME: Record<ReportPdfFontKey, string> = {
  light: 'LatoReportLight',
  regular: 'LatoReportRegular',
  medium: 'LatoReportMedium',
  bold: 'LatoReportBold',
  italic: 'LatoReportItalic',
};
function registerReportFonts(doc: jsPDF, fonts: ReportPdfAssets['fonts']): void {
  const fallback: Record<ReportPdfFontKey, ReportPdfFontKey[]> = {
    light: ['light', 'regular'],
    regular: ['regular'],
    medium: ['medium', 'bold', 'regular'],
    bold: ['bold', 'medium', 'regular'],
    italic: ['italic', 'light', 'regular'],
  };
  for (const key of Object.keys(FONT_NAME) as ReportPdfFontKey[]) {
    const source = fallback[key].find((k) => fonts[k]);
    if (!source) continue;
    const vfs = `${FONT_NAME[key]}.ttf`;
    doc.addFileToVFS(vfs, fonts[source]!);
    doc.addFont(vfs, FONT_NAME[key], 'normal');
  }
}

const dateRu = (iso: string) => (iso ? iso.split('-').reverse().join('.') : 'дата не указана');
const shortDate = (iso: string) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '');
/** Число для таблиц: целое или с одним знаком после запятой. */
export function reportNumber(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '-';
  const r = Math.round(value * 10) / 10;
  return String(r).replace('.', ',');
}
/** Прямые кавычки "…" в текстах наблюдателей → «…». */
export function reportQuotes(text: string): string {
  let open = true;
  return (text || '').replace(/"/g, () => {
    const q = open ? '«' : '»';
    open = !open;
    return q;
  });
}
const percentText = (p: number | null) => (p == null ? '-' : `${Math.round(p)}%`);

type Cell = {
  text: string;
  /** Первая строка ячейки тёмным обычным начертанием (название блока), ниже text. */
  head?: string;
  font?: ReportPdfFontKey;
  color?: string;
  tone?: ReportTone;
  align?: 'left' | 'center' | 'right';
};
type Column = { title: string; width: number; align?: 'left' | 'center' | 'right' };

class ReportPdfWriter {
  readonly doc: jsPDF;
  readonly W: number;
  readonly H: number;
  readonly ML = 42;
  readonly MR = 42;
  readonly top = 78;
  readonly bottom: number;
  y: number;
  constructor(
    doc: jsPDF,
    private readonly assets: ReportPdfAssets,
    private readonly footerTitle: string,
  ) {
    this.doc = doc;
    this.W = doc.internal.pageSize.getWidth();
    this.H = doc.internal.pageSize.getHeight();
    this.bottom = this.H - 48;
    this.y = this.top;
    this.header();
  }
  get width() {
    return this.W - this.ML - this.MR;
  }
  font(key: ReportPdfFontKey, size: number, color: string = REPORT_PDF_COLORS.text) {
    this.doc.setFont(FONT_NAME[key], 'normal');
    this.doc.setFontSize(size);
    this.doc.setTextColor(color);
  }
  header() {
    const { doc } = this;
    const logo = this.assets.logo;
    if (logo) {
      const h = REPORT_PDF_LOGO_HEIGHT;
      doc.addImage(logo.dataUrl, 'PNG', this.ML, 24, h * logo.ratio, h);
    } else {
      this.font('medium', 9, REPORT_PDF_COLORS.heading);
      doc.text(REPORT_PDF_SCHOOL.toLocaleUpperCase('ru'), this.ML, 44, { baseline: 'top' });
    }
    doc.setDrawColor(REPORT_PDF_COLORS.accent);
    doc.setLineWidth(0.6);
    doc.line(this.ML, 64, this.W - this.MR, 64);
  }
  addPage() {
    this.doc.addPage();
    this.header();
    this.y = this.top;
  }
  ensure(height: number) {
    if (this.y + height > this.bottom) this.addPage();
  }
  lines(text: string, width: number, key: ReportPdfFontKey, size: number): string[] {
    this.font(key, size);
    return this.doc.splitTextToSize(text || '', width) as string[];
  }
  /** Абзац с переносами, страницы добавляются по ходу. */
  paragraph(text: string, opts: { key?: ReportPdfFontKey; size?: number; color?: string; indent?: number; gap?: number } = {}) {
    const key = opts.key ?? 'light',
      size = opts.size ?? 10,
      indent = opts.indent ?? 0;
    const lh = size * 1.35;
    for (const line of this.lines(text, this.width - indent, key, size)) {
      this.ensure(lh);
      this.font(key, size, opts.color ?? REPORT_PDF_COLORS.text);
      this.doc.text(line, this.ML + indent, this.y, { baseline: 'top' });
      this.y += lh;
    }
    this.y += opts.gap ?? 4;
  }
  /** Заголовок раздела не остаётся внизу листа: вместе с ним должно поместиться follow пунктов содержимого. */
  section(title: string, follow = 64) {
    this.ensure(36 + follow);
    this.y += 8;
    const { doc } = this;
    doc.setFillColor(REPORT_PDF_COLORS.accent);
    doc.rect(this.ML, this.y, 2.5, 14, 'F');
    this.font('medium', 11.5, REPORT_PDF_COLORS.heading);
    doc.text(title, this.ML + 9, this.y + 1.5, { baseline: 'top' });
    doc.setDrawColor(REPORT_PDF_COLORS.rule);
    doc.setLineWidth(0.5);
    doc.line(this.ML, this.y + 19, this.W - this.MR, this.y + 19);
    this.y += 28;
  }
  /** Строка из частей разного цвета; если не помещается, каждая часть с новой строки с переносом. */
  segments(parts: { text: string; key?: ReportPdfFontKey; color?: string }[], size = 10, gap = 2) {
    const lh = size * 1.35;
    const width = parts.reduce((n, p) => {
      this.font(p.key ?? 'light', size);
      return n + this.doc.getTextWidth(p.text);
    }, 0);
    if (width <= this.width) {
      this.ensure(lh);
      let x = this.ML;
      for (const p of parts) {
        this.font(p.key ?? 'light', size, p.color ?? REPORT_PDF_COLORS.text);
        this.doc.text(p.text, x, this.y, { baseline: 'top' });
        x += this.doc.getTextWidth(p.text);
      }
      this.y += lh + gap;
      return;
    }
    for (const p of parts) this.paragraph(p.text.replace(/^ · /, ''), { key: p.key, size, color: p.color, gap: 0 });
    this.y += gap;
  }
  /** Текст с выделением уровня: от 85% полужирный, 50-69% и ниже 50% в бордовой рамке. */
  toneText(text: string, x: number, y: number, width: number, align: Cell['align'], tone: ReportTone, size: number) {
    const { doc } = this;
    const key: ReportPdfFontKey = tone === 'bold' ? 'bold' : tone === 'plain' ? 'light' : 'regular';
    const color =
      tone === 'mid' ? REPORT_PDF_COLORS.midInk : tone === 'strong' ? REPORT_PDF_COLORS.strongInk : REPORT_PDF_COLORS.plain;
    this.font(key, size, color);
    const tw = doc.getTextWidth(text);
    const tx = align === 'right' ? x + width - tw : align === 'center' ? x + (width - tw) / 2 : x;
    if (tone === 'mid' || tone === 'strong') {
      doc.setFillColor(tone === 'mid' ? REPORT_PDF_COLORS.midBg : REPORT_PDF_COLORS.strongBg);
      doc.setDrawColor(tone === 'mid' ? REPORT_PDF_COLORS.midBorder : REPORT_PDF_COLORS.strongBorder);
      doc.setLineWidth(0.6);
      doc.roundedRect(tx - 3.5, y - 2.5, tw + 7, size * 1.25 + 3, 2, 2, 'FD');
      this.font(key, size, color);
    }
    doc.text(text, tx, y, { baseline: 'top' });
  }
  table(columns: Column[], rows: Cell[][], opts: { size?: number; boldLast?: boolean } = {}) {
    const size = opts.size ?? 9;
    const lh = size * 1.3;
    const pad = 5;
    const { doc } = this;
    const drawHead = () => {
      const heads = columns.map((c) => this.lines(c.title, c.width - pad * 2, 'regular', size - 0.5));
      const h = Math.max(...heads.map((l) => l.length)) * lh + pad * 2;
      this.ensure(h + lh + pad * 2);
      let x = this.ML;
      columns.forEach((c, i) => {
        this.font('regular', size - 0.5, REPORT_PDF_COLORS.tableHead);
        heads[i].forEach((line, j) => {
          const tw = doc.getTextWidth(line);
          const tx = c.align === 'right' ? x + c.width - pad - tw : c.align === 'center' ? x + (c.width - tw) / 2 : x + pad;
          doc.text(line, tx, this.y + pad + j * lh, { baseline: 'top' });
        });
        x += c.width;
      });
      this.y += h;
      doc.setDrawColor(REPORT_PDF_COLORS.tableRule);
      doc.setLineWidth(0.8);
      doc.line(this.ML, this.y, this.ML + columns.reduce((n, c) => n + c.width, 0), this.y);
    };
    drawHead();
    rows.forEach((row, rowIndex) => {
      const last = opts.boldLast && rowIndex === rows.length - 1;
      const wrapped = row.map((cell, i) =>
        cell.tone ? [cell.text] : this.lines(cell.text, columns[i].width - pad * 2, cell.font ?? (last ? 'medium' : 'light'), size),
      );
      const heads = row.map((cell, i) => (cell.head ? this.lines(cell.head, columns[i].width - pad * 2, 'regular', size) : []));
      const h =
        Math.max(...wrapped.map((l, i) => (heads[i].length + (row[i].text ? l.length : 0)) || 1)) * lh + pad * 2;
      if (this.y + h > this.bottom) {
        this.addPage();
        drawHead();
      }
      let x = this.ML;
      row.forEach((cell, i) => {
        const c = columns[i];
        const align = cell.align ?? c.align ?? 'left';
        if (cell.tone) {
          this.toneText(cell.text, x + pad, this.y + pad, c.width - pad * 2, align, last && cell.tone === 'plain' ? 'bold' : cell.tone, size);
        } else {
          heads[i].forEach((line, j) => {
            this.font('regular', size, REPORT_PDF_COLORS.blockName);
            doc.text(line, x + pad, this.y + pad + j * lh, { baseline: 'top' });
          });
          const shift = heads[i].length * lh;
          this.font(cell.font ?? (last ? 'medium' : 'light'), size, cell.color ?? REPORT_PDF_COLORS.text);
          if (cell.text) wrapped[i].forEach((line, j) => {
            const tw = doc.getTextWidth(line);
            const tx = align === 'right' ? x + c.width - pad - tw : align === 'center' ? x + (c.width - tw) / 2 : x + pad;
            doc.text(line, tx, this.y + pad + shift + j * lh, { baseline: 'top' });
          });
        }
        x += c.width;
      });
      this.y += h;
      doc.setDrawColor(REPORT_PDF_COLORS.tableRule);
      doc.setLineWidth(0.4);
      doc.line(this.ML, this.y, this.ML + columns.reduce((n, c) => n + c.width, 0), this.y);
    });
    this.y += 6;
  }
  /** Заголовок отчёта слева и белый блок итога в правом верхнем углу. */
  titleBlock(title: string, facts: string[], corner: { big: string; lines: { label: string; value: string }[] }) {
    const { doc } = this;
    const boxW = 200;
    const leftW = this.width - boxW - 18;
    const startY = this.y;
    this.font('medium', 19, REPORT_PDF_COLORS.text);
    doc.text(title, this.ML, this.y, { baseline: 'top' });
    let y = this.y + 30;
    for (const fact of facts) {
      for (const line of this.lines(fact, leftW, 'light', 10)) {
        this.font('light', 10, REPORT_PDF_COLORS.text);
        doc.text(line, this.ML, y, { baseline: 'top' });
        y += 14;
      }
    }
    // Угол: крупно итог, ниже уровни.
    // Подпись обычным цветом, слова уровня бордовым; длинное значение переносится на следующую строку.
    const inner = boxW - 24;
    const cornerLines: { label: string; value: string }[] = [];
    for (const l of corner.lines) {
      this.font('light', 9.5);
      const labelW = this.doc.getTextWidth(l.label);
      this.font('regular', 9.5);
      if (labelW + this.doc.getTextWidth(l.value) <= inner) cornerLines.push(l);
      else {
        // Уровень начинается на той же строке, что и подпись; продолжение в скобках переносится.
        const [first, ...rest] = this.lines(l.value, inner - labelW, 'regular', 9.5);
        cornerLines.push({ label: l.label, value: first || '' });
        for (const v of this.lines(rest.join(' '), inner, 'regular', 9.5)) if (v) cornerLines.push({ label: '', value: v });
      }
    }
    const boxH = 16 + 26 + cornerLines.length * 13 + 12;
    const bx = this.W - this.MR - boxW;
    doc.setFillColor(REPORT_PDF_COLORS.white);
    doc.setDrawColor(REPORT_PDF_COLORS.boxBorder);
    doc.setLineWidth(0.6);
    doc.rect(bx, startY, boxW, boxH, 'FD');
    this.font('medium', 22, REPORT_PDF_COLORS.text);
    doc.text(corner.big, bx + 12, startY + 12, { baseline: 'top' });
    let cy = startY + 16 + 26;
    for (const line of cornerLines) {
      this.font('light', 9.5, REPORT_PDF_COLORS.text);
      doc.text(line.label, bx + 12, cy, { baseline: 'top' });
      const lw = line.label ? doc.getTextWidth(line.label) : 0;
      this.font('regular', 9.5, REPORT_PDF_COLORS.accent);
      doc.text(line.value, bx + 12 + lw, cy, { baseline: 'top' });
      cy += 13;
    }
    this.y = Math.max(y, startY + boxH) + 10;
  }
  bullets(items: string[]) {
    for (const item of items) {
      const lines = this.lines(item, this.width - 14, 'light', 10);
      lines.forEach((line, i) => {
        this.ensure(14);
        this.font('light', 10, REPORT_PDF_COLORS.text);
        if (i === 0) {
          this.doc.setFillColor(REPORT_PDF_COLORS.accent);
          this.doc.circle(this.ML + 3, this.y + 5.5, 1.4, 'F');
        }
        this.doc.text(line, this.ML + 12, this.y, { baseline: 'top' });
        this.y += 13.5;
      });
      this.y += 3;
    }
  }
  footers() {
    const total = this.doc.getNumberOfPages();
    for (let i = 1; i <= total; i++) {
      this.doc.setPage(i);
      this.font('light', 8, REPORT_PDF_COLORS.muted);
      this.doc.text(`${REPORT_PDF_SCHOOL} · ${this.footerTitle} · стр. ${i} из ${total}`, this.W / 2, this.H - 30, {
        align: 'center',
        baseline: 'top',
      });
    }
  }
}

async function newReportDoc(assets: ReportPdfAssets, footerTitle: string, title: string) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait', compress: true });
  registerReportFonts(doc, assets.fonts);
  doc.setProperties({ title, creator: 'Пульс' });
  return new ReportPdfWriter(doc, assets, footerTitle);
}

const totalText = (total: number | null, max: number, percent: number | null) =>
  total == null || percent == null ? 'нет итога' : `${displayScore(total, max)} из ${max}`;

/**
 * «Отчёт по уроку»: собирает PDF по данным lessonPdfData.
 * forTeacher: формат «с баллами» для учителя: наблюдатели уже «Наблюдатель N» (имена не сокращаются),
 * в шапке число наблюдателей, в колонтитуле «Отчёт по уроку для учителя».
 */
export async function buildLessonReportPdf(
  data: LessonPdfData,
  assets: ReportPdfAssets,
  opts: { forTeacher?: boolean } = {},
): Promise<jsPDF> {
  const forTeacher = opts.forTeacher === true;
  const nameOf = (name: string) => (forTeacher ? name : shortName(name));
  const w = await newReportDoc(
    assets,
    forTeacher ? TEACHER_REPORT_FOOTER : 'Отчёт по уроку',
    `Отчёт по уроку ${dateRu(data.date)}`,
  );
  const facts = [
    `Учитель: ${data.teacher}`,
    `Кафедра: ${data.department}`,
    `Дата: ${dateRu(data.date)} · класс: ${data.className || '-'} · предмет: ${data.subject || '-'}${data.online ? ' · онлайн' : ''}`,
    forTeacher
      ? `Наблюдателей на уроке: ${data.observers.length}`
      : `${data.observers.length > 1 ? 'Наблюдатели' : 'Наблюдатель'}: ${data.observers.map(shortName).join(', ')}`,
  ];
  const corner = [
    { label: 'по баллам: ', value: levelLower(data.scoreLevel) },
    { label: 'наблюдатель: ', value: observerSummaryText(data.observerLevels).replace(/^наблюдатель: /, '') },
    ...(data.limit.length ? [{ label: 'уровень ограничен: ', value: data.limit.join(', ') }] : []),
    ...(data.preliminary && data.percent != null ? [{ label: 'итог предварительный', value: '' }] : []),
  ];
  w.titleBlock('Отчёт по уроку', facts, {
    big: data.preliminary && data.percent != null ? `≈ ${totalText(data.total, data.max, data.percent)}` : totalText(data.total, data.max, data.percent),
    lines: corner,
  });

  w.section('Баллы по блокам');
  // Колонка наблюдателя по ширине его фамилии (заголовок переносится по словам, не по буквам).
  w.font('regular', 8.5);
  const widest = Math.max(...data.observers.flatMap((o) => nameOf(o).split(' ').map((p) => w.doc.getTextWidth(p))), 30);
  const obsW = Math.min(90, Math.max(48, widest + 14, 200 / Math.max(1, data.observers.length)));
  const fixed = obsW * data.observers.length + 50 + 42 + 42;
  w.table(
    [
      { title: 'Блок', width: w.width - fixed },
      ...data.observers.map((o) => ({ title: nameOf(o), width: obsW, align: 'center' as const })),
      { title: 'Урок', width: 50, align: 'center' },
      { title: 'Макс.', width: 42, align: 'center' },
      { title: '%', width: 42, align: 'center' },
    ],
    [
      ...data.blocks.map((b): Cell[] => [
        { text: reportBlockName(b), font: 'regular', color: REPORT_PDF_COLORS.blockName },
        ...b.values.map((v) => ({ text: b.max ? reportNumber(v) : '-' })),
        { text: b.max ? reportNumber(b.mean) : '-' },
        { text: b.max ? String(b.max) : 'не учит.' },
        { text: percentText(b.percent), tone: reportPercentTone(b.percent) },
      ]),
      [
        { text: 'Итог', font: 'medium', color: REPORT_PDF_COLORS.blockName },
        ...data.totalRow.values.map((v) => ({ text: reportNumber(v), font: 'medium' as const })),
        { text: reportNumber(data.totalRow.mean), font: 'medium' },
        { text: String(data.totalRow.max), font: 'medium' },
        { text: percentText(data.totalRow.percent), tone: reportPercentTone(data.totalRow.percent) },
      ],
    ],
    { boldLast: true },
  );

  w.section('Сильные стороны урока');
  w.paragraph(
    data.strengths.length
      ? data.strengths.map((s) => `${s.code} ${s.title}`).join(', ')
      : 'Пунктов с полным баллом у всех наблюдателей нет.',
  );

  w.section('Слабые стороны урока');
  if (data.weak.length) {
    w.table(
      [
        { title: 'Пункт', width: 130 },
        { title: 'Что отметили наблюдатели', width: w.width - 130 - 70 },
        { title: 'Балл', width: 70, align: 'center' },
      ],
      data.weak.map((item) => [
        { text: `${item.code} ${item.title}`, font: 'regular', color: REPORT_PDF_COLORS.blockName },
        { text: item.answers.map((a) => `${a.name}: ${reportQuotes(a.answer)}`).join('\n') },
        { text: `${reportNumber(item.value)} из ${item.max}`, tone: reportPercentTone(item.percent) },
      ]),
    );
  } else {
    w.paragraph('Пунктов ниже 70% от максимума нет.');
  }
  w.paragraph(REPORT_WEAK_NOTE, { key: 'italic', size: 8, color: REPORT_PDF_COLORS.muted });

  // Заголовок «Отзывы наблюдателей» переносится вместе с началом первого отзыва.
  w.section('Отзывы наблюдателей', 60);
  for (const r of data.reviews) {
    w.ensure(44);
    w.segments([
      { text: nameOf(r.name), key: 'medium', color: REPORT_PDF_COLORS.accent },
      { text: ` · по баллам: ${levelLower(r.scoreLevel)} · оценка наблюдателя: ${levelLower(r.observerLevel)}`, key: 'regular' },
    ]);
    w.paragraph(reportQuotes(r.text) || 'Общие выводы не заполнены.', { color: r.text ? REPORT_PDF_COLORS.text : REPORT_PDF_COLORS.muted });
    if (r.practice) w.paragraph(`Что я возьму с собой: ${reportQuotes(r.practice)}`);
    w.y += 6;
  }
  w.footers();
  return w.doc;
}

/* ── Отчёт по уроку для учителя (ТЗ 15.12.2026): «без баллов» по образцу и «с баллами» ── */

export const TEACHER_REPORT_FOOTER = 'Отчёт по уроку для учителя';
/** Цвета оценок блоков в отчёте для учителя. */
export const TEACHER_GRADE_COLORS: Record<string, string> = {
  'зона роста': '#A8394B',
  норма: '#8C8C8C',
  'сильная сторона': '#333333',
  'не оценивался': '#8C8C8C',
};

/** Данные формата «с баллами» в виде данных полного отчёта (наблюдатели уже «Наблюдатель N»). */
export function teacherReportAsLessonPdf(report: TeacherLessonReportWithScores): LessonPdfData {
  return {
    teacher: report.teacher,
    department: report.department,
    date: report.date,
    className: report.className,
    subject: report.subject,
    online: report.online,
    observers: report.observers,
    total: report.total,
    max: report.max,
    percent: report.percent,
    preliminary: report.preliminary,
    scoreLevel: report.scoreLevel,
    observerLevels: report.observerLevels,
    observerLowest: report.observerLowest,
    limit: report.limit,
    blocks: report.blocks,
    totalRow: report.totalRow,
    strengths: report.strengths,
    weak: report.weak,
    reviews: report.reviews,
  };
}

/** «Отчёт по уроку для учителя» в формате «без баллов»: как образец, без чисел и имён наблюдателей. */
async function buildTeacherNoScoresPdf(report: TeacherLessonReportNoScores, assets: ReportPdfAssets): Promise<jsPDF> {
  const w = await newReportDoc(assets, TEACHER_REPORT_FOOTER, `Отчёт по уроку ${dateRu(report.date)}`);
  const { doc } = w;
  const boxW = 180;
  const leftW = w.width - boxW - 18;
  const startY = w.y;
  w.font('medium', 19, REPORT_PDF_COLORS.accent);
  doc.text('Отчёт по уроку', w.ML, startY, { baseline: 'top' });
  let y = startY + 30;
  const line = (text: string, key: ReportPdfFontKey, color: string) => {
    for (const l of w.lines(text, leftW, key, 10.5)) {
      w.font(key, 10.5, color);
      doc.text(l, w.ML, y, { baseline: 'top' });
      y += 15;
    }
  };
  line([report.teacher, report.department].filter(Boolean).join(' · '), 'medium', REPORT_PDF_COLORS.text);
  line(
    [dateRu(report.date), report.className ? `${report.className} класс` : '', report.subject, report.online ? 'онлайн' : '']
      .filter(Boolean)
      .join(' · '),
    'light',
    REPORT_PDF_COLORS.text,
  );
  line(`Наблюдателей на уроке: ${report.observerCount}`, 'light', REPORT_PDF_COLORS.muted);
  // Рамка «Уровень урока» справа: подпись и уровень словами, без чисел.
  const bx = w.W - w.MR - boxW;
  const boxH = 74;
  doc.setFillColor(REPORT_PDF_COLORS.white);
  doc.setDrawColor(REPORT_PDF_COLORS.boxBorder);
  doc.setLineWidth(0.6);
  doc.rect(bx, startY, boxW, boxH, 'FD');
  w.font('light', 9, REPORT_PDF_COLORS.muted);
  doc.text('Уровень урока', bx + boxW / 2, startY + 10, { align: 'center', baseline: 'top' });
  w.font('medium', 15, REPORT_PDF_COLORS.accent);
  doc.text(report.lessonLevel, bx + boxW / 2, startY + 26, { align: 'center', baseline: 'top' });
  w.y = Math.max(y, startY + boxH) + 12;

  w.section('Блоки урока');
  w.table(
    [
      { title: 'Блок', width: w.width - 150 },
      { title: 'Оценка', width: 150 },
    ],
    report.blocks.map((b) => [
      { text: reportBlockName(b), font: 'regular', color: REPORT_PDF_COLORS.blockName },
      { text: b.grade, font: 'medium', color: TEACHER_GRADE_COLORS[b.grade] || REPORT_PDF_COLORS.text },
    ]),
  );

  w.section('Сильные стороны урока');
  if (report.strengths.length) w.bullets(report.strengths.map((s) => `${s.code} ${s.title}`));
  else w.paragraph('Пунктов с полным баллом у всех наблюдателей нет.');

  w.section('Над чем стоит работать');
  if (report.growth.length) {
    w.table(
      [
        { title: 'Пункт', width: 160 },
        { title: 'Что отметили наблюдатели', width: w.width - 160 },
      ],
      report.growth.map((item) => [
        { text: `${item.code} ${item.title}`, font: 'regular', color: REPORT_PDF_COLORS.blockName },
        { text: item.answers.map((a) => `${a.name}: ${reportQuotes(a.answer)}`).join('; '), color: REPORT_PDF_COLORS.plain },
      ]),
    );
  } else {
    w.paragraph('Пунктов, над которыми стоит работать, нет.');
  }

  w.section('Отзывы наблюдателей', 60);
  for (const r of report.reviews) {
    w.ensure(44);
    w.segments([{ text: `${r.name} · оценка урока: ${r.level}`, key: 'medium', color: REPORT_PDF_COLORS.accent }]);
    w.paragraph(reportQuotes(r.text) || 'Общие выводы не заполнены.', {
      indent: 12,
      color: r.text ? REPORT_PDF_COLORS.text : REPORT_PDF_COLORS.muted,
    });
    w.y += 6;
  }
  w.footers();
  return doc;
}

/** PDF «Отчёт по уроку для учителя» в формате снимка: «без баллов» или «с баллами». */
export async function buildTeacherLessonReportPdf(report: TeacherLessonReport, assets: ReportPdfAssets): Promise<jsPDF> {
  return report.format === 'with_scores'
    ? buildLessonReportPdf(teacherReportAsLessonPdf(report), assets, { forTeacher: true })
    : buildTeacherNoScoresPdf(report, assets);
}

export async function downloadTeacherLessonReportPdf(report: TeacherLessonReport): Promise<void> {
  const doc = await buildTeacherLessonReportPdf(report, await loadReportPdfAssets());
  downloadPdfBlobAsFile(
    doc.output('blob'),
    reportPdfFileName(['Отчёт_по_уроку_для_учителя', report.teacher.split(/\s+/)[0] || '', dateRu(report.date), report.className]),
  );
}

/** «Сводка по педагогу» за период: собирает PDF по данным teacherPdfData. */
export async function buildTeacherSummaryPdf(data: TeacherPdfData, assets: ReportPdfAssets): Promise<jsPDF> {
  const w = await newReportDoc(assets, 'Сводка по педагогу', `Сводка по педагогу ${data.periodLabel}`);
  const facts = [
    `Учитель: ${data.teacher}`,
    `Кафедра: ${data.department}`,
    `${data.subjects.length > 1 ? 'Предметы' : 'Предмет'}: ${data.subjects.join(', ') || '-'}`,
    `Период: ${data.periodLabel} (${dateRu(data.from)} - ${dateRu(data.to)})`,
    `Уроков: ${data.lessonCount} · наблюдений: ${data.observationCount}`,
  ];
  w.titleBlock('Сводка по педагогу', facts, {
    big: data.percent == null ? 'нет итога' : `${displayScore(data.percent)} из 100`,
    lines: [
      { label: 'по баллам: ', value: levelLower(data.scoreLevel) },
      {
        label: 'наблюдатель: ',
        value: data.observerLowest
          ? `${levelLower(data.observerLowest.level)} (${shortDate(data.observerLowest.date)})`
          : 'нет оценки',
      },
    ],
  });

  w.section('Уроки');
  if (data.lessons.length) {
    w.table(
      [
        { title: 'Дата', width: 62 },
        { title: 'Класс', width: 48 },
        { title: 'Итог', width: 64, align: 'center' },
        { title: 'По баллам', width: 84 },
        { title: 'Оценки наблюдателей', width: w.width - 62 - 48 - 64 - 84 - 100 },
        { title: 'Уровень урока', width: 100 },
      ],
      data.lessons.map((l) => [
        { text: dateRu(l.date) },
        { text: l.className || '-' },
        { text: `${l.preliminary && l.total != null ? '≈ ' : ''}${totalText(l.total, l.max, l.percent)}` },
        { text: levelLower(l.scoreLevel) },
        { text: l.observerLevels.filter((i) => i >= 0).map(levelLower).join(', ') || 'нет оценки' },
        l.lessonLevel >= 0 && l.lessonLevel < 3
          ? { text: levelLower(l.lessonLevel), tone: reportLevelTone(l.lessonLevel) }
          : { text: levelLower(l.lessonLevel) },
      ]),
    );
  } else {
    w.paragraph('За выбранный период уроков нет.');
  }

  if (data.lessons.length) {
    w.section('Баллы по блокам');
    const count = data.lessons.length;
    const tail = 44 + 40 + 40 + 78;
    const lessonW = Math.min(52, Math.max(30, (w.width - 150 - tail) / count));
    const showLessons = count <= 8;
    const blockW = w.width - tail - (showLessons ? lessonW * count : 0);
    w.table(
      [
        { title: 'Блок', width: blockW },
        ...(showLessons
          ? data.lessons.map((l) => ({ title: `${shortDate(l.date)} · ${l.className}`, width: lessonW, align: 'center' as const }))
          : []),
        { title: 'Среднее', width: 44, align: 'center' },
        { title: 'Макс.', width: 40, align: 'center' },
        { title: '%', width: 40, align: 'center' },
        { title: 'Оценка', width: 78 },
      ],
      data.blocks.map((b) => [
        { text: reportBlockName(b), font: 'regular', color: REPORT_PDF_COLORS.blockName },
        ...(showLessons ? b.values.map((v) => ({ text: reportNumber(v) })) : []),
        { text: reportNumber(b.mean) },
        { text: b.maxText || 'не учит.' },
        { text: percentText(b.percent), tone: reportPercentTone(b.percent) },
        {
          text: b.grade || '-',
          color: b.grade === 'зона роста' ? REPORT_PDF_COLORS.accent : REPORT_PDF_COLORS.plain,
          font: b.grade === 'зона роста' ? 'regular' : 'light',
        },
      ]),
      { size: count > 5 ? 8 : 9 },
    );
    if (!showLessons) w.paragraph('Уроков больше восьми: по урокам баллы не показаны, только среднее.', { size: 8, color: REPORT_PDF_COLORS.muted });

    w.section('Что хорошо и что нужно усилить: по блокам');
    // Все 10 блоков: название в первой колонке, пустая ячейка «-».
    const nameW = 190;
    w.table(
      [
        { title: 'Блок', width: nameW },
        { title: 'Хорошо', width: (w.width - nameW) / 2 },
        { title: 'Нужно усилить', width: (w.width - nameW) / 2 },
      ],
      REPORT_BLOCKS.map((block) => {
        const good = data.good.find((b) => b.n === block.n);
        const improve = data.improve.find((b) => b.n === block.n);
        return [
          { text: reportBlockName(block), font: 'regular', color: REPORT_PDF_COLORS.blockName },
          { text: good?.items.length ? good.items.map((i) => `${i.code} ${i.title}`).join(', ') : '-' },
          {
            text: improve?.items.length
              ? improve.items.map((i) => `${i.code} ${i.title} (${reportNumber(i.value)} из ${reportNumber(i.max)})`).join(', ')
              : '-',
          },
        ];
      }),
    );

    w.section('Сильные стороны');
    // Без формулировки в справочнике выводится только название пункта.
    const point = (s: { code: string; title: string; text: string }) =>
      `${s.code} ${s.title.charAt(0).toLocaleUpperCase('ru')}${s.title.slice(1)}.${s.text ? ` ${s.text}` : ''}`;
    if (data.strengths.length) w.bullets(data.strengths.map(point));
    else w.paragraph('Пунктов с полным баллом на всех уроках в блоках «сильная сторона» нет.');
    w.section('Над чем стоит работать');
    if (data.growth.length) w.bullets(data.growth.map(point));
    else w.paragraph('Пунктов ниже 70% нет.');
  }
  w.footers();
  return w.doc;
}

/** Имя файла без символов, которые не любят файловые системы. */
export function reportPdfFileName(parts: string[]): string {
  return `${parts
    .filter(Boolean)
    .join('_')
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, '_')}.pdf`;
}

export async function downloadLessonReportPdf(data: LessonPdfData): Promise<void> {
  const doc = await buildLessonReportPdf(data, await loadReportPdfAssets());
  downloadPdfBlobAsFile(
    doc.output('blob'),
    reportPdfFileName(['Отчёт_по_уроку', data.teacher.split(/\s+/)[0] || '', dateRu(data.date), data.className]),
  );
}

export async function downloadTeacherSummaryPdf(data: TeacherPdfData): Promise<void> {
  const doc = await buildTeacherSummaryPdf(data, await loadReportPdfAssets());
  downloadPdfBlobAsFile(
    doc.output('blob'),
    reportPdfFileName(['Сводка_по_педагогу', data.teacher.split(/\s+/)[0] || '', data.periodLabel]),
  );
}
