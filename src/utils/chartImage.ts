import { downloadBlob, fileStamp } from './csvExport';

export interface LegendItem {
  name: string;
  color: string;
  printColor: string;
  dash?: string;
}

const FONT = 'Arial, Helvetica, sans-serif';

/** Mengubah grafik menjadi PNG berlatar putih (2x) yang siap ditempel ke laporan. */
export async function downloadChartPng(
  container: HTMLElement,
  title: string,
  legend: LegendItem[],
  printColors: Record<string, string>,
  filePrefix: string
) {
  const svg = container.querySelector<SVGSVGElement>('.recharts-wrapper > svg');
  if (!svg) return;
  const { width, height } = svg.getBoundingClientRect();
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.setAttribute('style', `font-family:${FONT}`);
  let markup = new XMLSerializer().serializeToString(clone);
  for (const [from, to] of Object.entries(printColors)) {
    markup = markup.replace(new RegExp(`${from}(?![0-9a-f])`, 'gi'), to);
  }

  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  await img.decode();

  const scale = 2;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const legendFont = `12px ${FONT}`;
  const titleFont = `bold 15px ${FONT}`;

  // Bungkus judul & legenda agar tidak terpotong pada grafik sempit
  ctx.font = titleFont;
  const titleLines: string[] = [];
  for (const word of title.split(' ')) {
    const cur = titleLines[titleLines.length - 1];
    if (cur !== undefined && ctx.measureText(`${cur} ${word}`).width < width - 24) {
      titleLines[titleLines.length - 1] = `${cur} ${word}`;
    } else titleLines.push(word);
  }
  ctx.font = legendFont;
  const rows: { item: LegendItem; w: number }[][] = [[]];
  let used = 0;
  for (const item of legend) {
    const w = 34 + ctx.measureText(item.name).width + 18;
    if (used + w > width - 16 && rows[rows.length - 1].length) {
      rows.push([]);
      used = 0;
    }
    rows[rows.length - 1].push({ item, w });
    used += w;
  }
  const top = 14 + titleLines.length * 20;
  const totalHeight = top + height + rows.length * 20 + 10;

  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(totalHeight * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, totalHeight);
  ctx.fillStyle = '#191919';
  ctx.font = titleFont;
  ctx.textAlign = 'center';
  titleLines.forEach((l, i) => ctx.fillText(l, width / 2, 24 + i * 20));
  ctx.drawImage(img, 0, top, width, height);

  ctx.font = legendFont;
  ctx.textAlign = 'left';
  rows.forEach((r, i) => {
    let x = (width - r.reduce((a, b) => a + b.w, 0)) / 2;
    const y = top + height + 14 + i * 20;
    for (const { item, w } of r) {
      ctx.strokeStyle = item.printColor;
      ctx.lineWidth = 2;
      ctx.setLineDash(item.dash ? item.dash.split(' ').map(Number) : []);
      ctx.beginPath();
      ctx.moveTo(x, y - 4);
      ctx.lineTo(x + 28, y - 4);
      ctx.stroke();
      ctx.fillStyle = '#333333';
      ctx.fillText(item.name, x + 34, y);
      x += w;
    }
  });

  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  if (blob) downloadBlob(blob, `${filePrefix}-${fileStamp()}.png`);
}
