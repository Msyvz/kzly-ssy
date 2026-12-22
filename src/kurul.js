// Kurul sunumu (PowerPoint) — tarayıcıda üretilir. Veri app.js'te hazırlanır (kurulData), burada yalnızca çizilir.
import pptxgen from 'pptxgenjs';
import JSZip from 'jszip';

const THEME = {
  name: 'Denge Grubu', headFontFace: 'Calibri', bodyFontFace: 'Calibri',
  colors: { dk1: '1F2433', lt1: 'FFFFFF', dk2: '1D2A5B', lt2: 'F3F4F7', accent1: 'E01A22', accent2: '1D2A5B', accent3: '2E9E5B', accent4: 'E8A317', accent5: '8A91A0', accent6: '1F3A68', hlink: '1F3A68', folHlink: '6D2E46' },
};
const HEX = THEME.colors;
const SLOTS = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
const RC = { kirmizi: HEX.accent1, sari: HEX.accent4, yesil: HEX.accent3 };
const ROWS = 8; // tablo: slayt başına proje satırı

// SVG logoyu PNG'ye çevir (PowerPoint'te her sürümde düzgün görünsün)
function logoPng(svg, color) {
  return new Promise((res) => {
    const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/currentColor/g, color));
    const img = new Image();
    img.onload = () => {
      const r = (img.naturalWidth || 300) / (img.naturalHeight || 100), h = 300, w = Math.round(h * r);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(img, 0, 0, w, h);
      res({ data: cv.toDataURL('image/png'), ratio: r });
    };
    img.onerror = () => res(null);
    img.src = src;
  });
}

// pptxgenjs temayı yazamıyor: renkleri ppt/theme/theme1.xml'e işle, bilinen iki hatayı düzelt
async function applyTheme(buf) {
  const zip = await JSZip.loadAsync(buf);
  const part = 'ppt/theme/theme1.xml';
  const scheme = `<a:clrScheme name="${THEME.name}">` + SLOTS.map((k) => `<a:${k}><a:srgbClr val="${HEX[k]}"/></a:${k}>`).join('') + '</a:clrScheme>';
  const xml = await zip.file(part).async('string');
  zip.file(part, xml.replace(/<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/, () => scheme).replace(/(<a:(?:theme|fontScheme)\b[^>]*?\bname=")[^"]*"/g, (_, h) => `${h}${THEME.name}"`));
  for (const name of Object.keys(zip.files)) {
    if (!name.endsWith('.xml')) continue;
    const x = await zip.file(name).async('string');
    if (x.includes('<c:crossesAt val="autoZero"/>')) zip.file(name, x.replaceAll('<c:crossesAt val="autoZero"/>', '<c:crosses val="autoZero"/>'));
  }
  for (const name of Object.keys(zip.files)) if (zip.files[name].dir) delete zip.files[name];
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
}

export async function kurulPptx(D) {
  const pres = new pptxgen();
  pres.layout = 'LAYOUT_16x9';
  pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
  pres.title = 'Denge Grubu Yönetim Kurulu Durum Raporu';
  pres.company = 'Denge Grubu';
  const C = pres.SchemeColor;
  const FOOT = 'Denge Grubu · Sistem ve Süreç Geliştirme Yönetimi';
  const tb = (o) => ({ margin: 0, isTextBox: true, ...o });

  pres.defineSlideMaster({ title: 'KAPAK', background: { color: HEX.dk2 }, objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: 0.6, y: 1.35, w: 8.8, h: 1.1, fontSize: 40, bold: true, color: C.background1, valign: 'top', align: 'left', margin: 0 }, text: '' } },
    { placeholder: { options: { name: 'body', type: 'body', x: 0.6, y: 2.5, w: 8.8, h: 0.8, fontSize: 18, color: 'D5D9E6', valign: 'top', align: 'left', margin: 0 }, text: '' } },
  ] });
  pres.defineSlideMaster({ title: 'ICERIK', background: { color: HEX.lt1 }, margin: [0.5, 0.5, 0.6, 0.5], objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: 0.5, y: 0.3, w: 9, h: 0.7, fontSize: 26, bold: true, color: C.text2, valign: 'middle', align: 'left', margin: 0 }, text: '' } },
    { text: { text: FOOT, options: { x: 0.5, y: 5.2, w: 6, h: 0.3, fontSize: 10, color: '8A91A0', margin: 0 } } },
  ], slideNumber: { x: 9.0, y: 5.2, w: 0.5, h: 0.3, fontSize: 10, color: '8A91A0', align: 'right' } });

  // 1) kapak
  pres.addSection({ title: 'Kapak' });
  const s1 = pres.addSlide({ masterName: 'KAPAK', sectionTitle: 'Kapak' });
  s1.addText('DENGE GRUBU', tb({ x: 0.6, y: 0.85, w: 6, h: 0.35, fontSize: 14, bold: true, color: C.accent1, charSpacing: 4, objectName: 'Ust baslik' }));
  s1.addText('Yönetim Kurulu Durum Raporu', { placeholder: 'title' });
  s1.addText(`Sistem ve Süreç Geliştirme Yönetimi · ${D.month}`, { placeholder: 'body' });
  const n = D.companies.length, gap = 0.2, cw = Math.min(2.05, (8.8 - gap * (n - 1)) / n), ch = 0.85, y = 4.05;
  for (let i = 0; i < n; i++) {
    const c = D.companies[i], x = 0.6 + i * (cw + gap);
    s1.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: cw, h: ch, rectRadius: 0.08, fill: { color: C.background1 }, line: { type: 'none' }, objectName: 'Logo karti ' + c.short });
    const L = c.svg ? await logoPng(c.svg, '#' + HEX.dk2) : null;
    if (L) {
      let lh = 0.5, lw = lh * L.ratio; if (lw > cw - 0.3) { lw = cw - 0.3; lh = lw / L.ratio; }
      s1.addImage({ data: L.data, x: x + (cw - lw) / 2, y: y + (ch - lh) / 2, w: lw, h: lh, altText: c.name + ' logosu', objectName: 'Logo ' + c.short });
    } else s1.addText(c.name, tb({ x, y, w: cw, h: ch, fontSize: 12, bold: true, color: C.text2, align: 'center', valign: 'middle' }));
  }
  s1.addText(`Rapor tarihi ${D.date}`, tb({ x: 0.6, y: 5.05, w: 6, h: 0.3, fontSize: 11, color: 'AEB5C8' }));

  // 2) grup özeti
  pres.addSection({ title: 'Özet' });
  const s2 = pres.addSlide({ masterName: 'ICERIK', sectionTitle: 'Özet' });
  s2.addText(D.title2, { placeholder: 'title' });
  const sw = 2.1, sg = 0.2;
  D.stats.forEach(([v, l, sub, warn], i) => {
    const x = 0.5 + i * (sw + sg);
    s2.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 1.15, w: sw, h: 1.25, rectRadius: 0.08, fill: { color: C.background2 }, line: { type: 'none' }, objectName: 'Gosterge karti ' + (i + 1) });
    s2.addText(v, tb({ x: x + 0.18, y: 1.25, w: sw - 0.36, h: 0.55, fontSize: 28, bold: true, color: warn ? C.accent1 : C.text2, fit: 'shrink' }));
    s2.addText(l, tb({ x: x + 0.18, y: 1.8, w: sw - 0.36, h: 0.27, fontSize: 12, bold: true, color: C.text1 }));
    s2.addText(sub, tb({ x: x + 0.18, y: 2.06, w: sw - 0.36, h: 0.27, fontSize: 10, color: '6B7383', fit: 'shrink' }));
  });
  const labels = D.companies.map((c) => c.short);
  s2.addChart(pres.charts.BAR, ['Kırmızı', 'Sarı', 'Yeşil'].map((nm, k) => ({ name: nm, labels, values: D.companies.map((c) => c.rag[k]) })), {
    x: 0.5, y: 2.6, w: 5.6, h: 2.5, barDir: 'bar', barGrouping: 'stacked', chartColors: [HEX.accent1, HEX.accent4, HEX.accent3],
    showTitle: true, title: 'Şirketlere göre proje durumu', titleFontSize: 12, titleColor: HEX.dk2, titleFontFace: '+mj-lt',
    showValue: true, dataLabelPosition: 'ctr', dataLabelColor: 'FFFFFF', dataLabelFontSize: 10, dataLabelFormatCode: '0;;;', dataLabelFontFace: '+mn-lt',
    catAxisLabelColor: '5A6272', catAxisLabelFontSize: 11, catAxisLabelFontFace: '+mn-lt', catAxisOrientation: 'maxMin',
    valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' },
    showLegend: true, legendPos: 'b', legendFontSize: 10, legendColor: '5A6272', legendFontFace: '+mn-lt', barGapWidthPct: 60, objectName: 'Proje durum grafigi' });
  s2.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 6.4, y: 2.6, w: 3.1, h: 2.5, rectRadius: 0.08, fill: { color: C.background2 }, line: { type: 'none' }, objectName: 'One cikanlar karti' });
  s2.addText('Öne çıkanlar', tb({ x: 6.6, y: 2.72, w: 2.7, h: 0.3, fontSize: 13, bold: true, color: C.text2 }));
  s2.addText(D.bullets.map((t, i) => ({ text: t, options: { bullet: true, breakLine: i < D.bullets.length - 1 } })),
    tb({ x: 6.6, y: 3.05, w: 2.75, h: 1.95, fontSize: 11, color: C.text1, paraSpaceAfter: 6, valign: 'top', fit: 'shrink', objectName: 'One cikanlar' }));

  // 3) proje durum tablosu (gerekirse birden çok slayt)
  pres.addSection({ title: 'Projeler' });
  // sayfalara dengeli böl (son slaytta tek satır kalmasın)
  const pn = Math.max(1, Math.ceil(D.projects.length / ROWS)), per = Math.ceil(D.projects.length / pn) || 1, pages = [];
  for (let i = 0; i < pn; i++) pages.push(D.projects.slice(i * per, (i + 1) * per));
  pages.forEach((rowsP, pi) => {
    const s = pres.addSlide({ masterName: 'ICERIK', sectionTitle: 'Projeler' });
    s.addText(D.title3 + (pi ? ` (devam ${pi + 1}/${pages.length})` : ''), { placeholder: 'title' });
    if (!rowsP.length) { s.addText('Açık proje bulunmuyor.', tb({ x: 0.5, y: 1.3, w: 9, h: 0.5, fontSize: 16, color: '6B7383' })); return; }
    const hdr = ['', 'Kod', 'Proje', 'Şirket', 'Durum', 'İlerleme', 'Bitiş', 'Not'].map((t) => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: HEX.dk2 } } }));
    const rows = rowsP.map((p, i) => {
      const f = { fill: { color: i % 2 ? HEX.lt2 : 'FFFFFF' } };
      return [{ text: '●', options: { ...f, color: RC[p[0]] || HEX.accent5, align: 'center', fontSize: 14 } }, ...p.slice(1).map((t, j) => ({ text: String(t ?? ''), options: { ...f, bold: j === 0, align: j === 4 || j === 5 ? 'center' : 'left' } }))];
    });
    s.addTable([hdr, ...rows], { x: 0.5, y: 1.15, w: 9, colW: [0.35, 1.05, 2.4, 0.75, 1.05, 0.75, 0.95, 1.7], fontSize: 10.5, color: HEX.dk1, rowH: 0.4, valign: 'middle', margin: [0, 0.06, 0, 0.06], border: { type: 'solid', pt: 0.5, color: 'E2E5EA' }, autoPage: false, objectName: 'Proje tablosu' });
    s.addText([{ text: '● ', options: { color: RC.kirmizi } }, { text: 'Kırmızı: müdahale gerekiyor   ' }, { text: '● ', options: { color: RC.sari } }, { text: 'Sarı: risk altında   ' }, { text: '● ', options: { color: RC.yesil } }, { text: 'Yeşil: yolunda' }],
      tb({ x: 0.5, y: Math.min(4.75, 1.15 + (rows.length + 1) * 0.4 + 0.15), w: 9, h: 0.3, fontSize: 10, color: '6B7383', objectName: 'Durum aciklamasi' }));
    s.addNotes('Durum renkleri Haftalık Durum ekranındaki değerlendirmeden gelir; elle renk girilmemişse sistem otomatik hesaplar.');
  });

  // 4) maliyet özeti + şirket tablosu (dönem paneldeki seçimle aynı)
  const K = D.cost;
  if (K) {
    pres.addSection({ title: 'Maliyetler' });
    const s5 = pres.addSlide({ masterName: 'ICERIK', sectionTitle: 'Maliyetler' });
    s5.addText(K.title, { placeholder: 'title' });
    K.stats.forEach(([v, l, sub, warn], i) => {
      const x = 0.5 + i * (sw + sg);
      s5.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 1.15, w: sw, h: 1.25, rectRadius: 0.08, fill: { color: C.background2 }, line: { type: 'none' }, objectName: 'Maliyet karti ' + (i + 1) });
      s5.addText(v, tb({ x: x + 0.18, y: 1.25, w: sw - 0.36, h: 0.55, fontSize: 28, bold: true, color: warn ? C.accent1 : C.text2, fit: 'shrink' }));
      s5.addText(l, tb({ x: x + 0.18, y: 1.8, w: sw - 0.36, h: 0.27, fontSize: 12, bold: true, color: C.text1 }));
      s5.addText(sub, tb({ x: x + 0.18, y: 2.06, w: sw - 0.36, h: 0.27, fontSize: 10, color: '6B7383', fit: 'shrink' }));
    });
    const mx = Math.max(0, ...K.byCo.map((c) => c.tot)), mn = mx >= 1e6, dv = mn ? 1e6 : 1e3, thr = Math.round((mx / dv) * 0.07 * 100) / 100; // küçük dilimlerde etiket gizlenir
    const SC = { it: HEX.dk2, D: HEX.accent1, L: HEX.accent4, G: HEX.accent3, O: HEX.accent5 };
    if (K.series.length) {
      s5.addChart(pres.charts.BAR, K.series.map(([nm, k]) => ({ name: nm, labels: K.byCo.map((c) => c.short), values: K.byCo.map((c) => Math.round((c[k] / dv) * 10) / 10) })), {
        x: 0.5, y: 2.6, w: 5.6, h: 2.5, barDir: 'bar', barGrouping: 'stacked', chartColors: K.series.map(([, k]) => SC[k]),
        showTitle: true, title: `Şirketlere göre dönem maliyeti (${mn ? 'milyon ₺' : 'bin ₺'})`, titleFontSize: 12, titleColor: HEX.dk2, titleFontFace: '+mj-lt',
        showValue: true, dataLabelPosition: 'ctr', dataLabelColor: 'FFFFFF', dataLabelFontSize: 9, dataLabelFormatCode: `[<${thr}]"";${mn ? '0.0' : '#,##0'}`, dataLabelFontFace: '+mn-lt',
        catAxisLabelColor: '5A6272', catAxisLabelFontSize: 11, catAxisLabelFontFace: '+mn-lt', catAxisOrientation: 'maxMin',
        valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' },
        showLegend: true, legendPos: 'b', legendFontSize: 10, legendColor: '5A6272', legendFontFace: '+mn-lt', barGapWidthPct: 60, objectName: 'Maliyet grafigi' });
    } else {
      s5.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.5, y: 2.6, w: 5.6, h: 2.5, rectRadius: 0.08, fill: { color: C.background2 }, line: { type: 'none' }, objectName: 'Maliyet bos' });
      s5.addText('Bu dönem için gerçekleşen maliyet ya da IT faturası kaydı yok.', tb({ x: 0.8, y: 2.6, w: 5.0, h: 2.5, fontSize: 14, color: '6B7383', align: 'center', valign: 'middle' }));
    }
    s5.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 6.4, y: 2.6, w: 3.1, h: 2.5, rectRadius: 0.08, fill: { color: C.background2 }, line: { type: 'none' }, objectName: 'Maliyet one cikanlar karti' });
    s5.addText('Öne çıkanlar', tb({ x: 6.6, y: 2.72, w: 2.7, h: 0.3, fontSize: 13, bold: true, color: C.text2 }));
    s5.addText(K.bullets.map((t, i) => ({ text: t, options: { bullet: true, breakLine: i < K.bullets.length - 1 } })),
      tb({ x: 6.6, y: 3.05, w: 2.75, h: 1.95, fontSize: 11, color: C.text1, paraSpaceAfter: 6, valign: 'top', fit: 'shrink', objectName: 'Maliyet one cikanlar' }));
    s5.addNotes(`Dönem: ${K.label} (Denge Grubu panelinde seçili dönem). Gerçekleşen maliyetler: donanım = donanım, cihaz, kira; lisans = lisans, bakım; geliştirme = geliştirme, danışmanlık. IT faturası, IT Fatura Kontrolü ekranındaki dönem faturalarının toplamıdır.`);

    const s6 = pres.addSlide({ masterName: 'ICERIK', sectionTitle: 'Maliyetler' });
    s6.addText(`Şirket bazında maliyet ve açık talepler · ${K.label.replace(/ \(.*\)$/, '')}`, { placeholder: 'title' });
    const m = (v) => (v ? (v >= 1e6 ? (v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' mn ₺' : v >= 1e3 ? Math.round(v / 1e3).toLocaleString('tr-TR') + ' bin ₺' : Math.round(v).toLocaleString('tr-TR') + ' ₺') : '—');
    const hdr = ['Şirket', 'IT faturası', 'Donanım', 'Lisans', 'Geliştirme', 'Diğer', 'Toplam', 'Açık talep'].map((t, j) => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: HEX.dk2 }, align: j && j < 7 ? 'right' : 'left' } }));
    const row = (r, i, tot) => r.map((v, j) => ({ text: j === 0 || j === 7 ? String(v) : m(v), options: { fill: { color: tot ? 'E6E8F0' : i % 2 ? HEX.lt2 : 'FFFFFF' }, bold: tot || j === 0 || j === 6, align: j && j < 7 ? 'right' : 'left', fontSize: j === 7 ? 9.5 : 10.5 } }));
    const rows = [...K.rows.map((r, i) => row(r, i, false)), row(K.total, 0, true)];
    s6.addTable([hdr, ...rows], { x: 0.5, y: 1.15, w: 9, colW: [1.25, 1.05, 0.95, 0.95, 1.0, 0.8, 1.1, 1.9], fontSize: 10.5, color: HEX.dk1, rowH: 0.42, valign: 'middle', margin: [0, 0.08, 0, 0.08], border: { type: 'solid', pt: 0.5, color: 'E2E5EA' }, autoPage: false, objectName: 'Maliyet tablosu' });
    s6.addText('Açık talep: maliyeti henüz gerçekleşmemiş donanım (D), lisans (L) ve geliştirme (G) talepleri; onaylandıkça önümüzdeki dönem maliyetlerine yansır.',
      tb({ x: 0.5, y: Math.min(4.6, 1.15 + (rows.length + 1) * 0.42 + 0.2), w: 9, h: 0.45, fontSize: 10, color: '6B7383', objectName: 'Maliyet aciklamasi' }));
  }

  // 5) risk özeti + risk listesi
  const R = D.risk, LC = { 4: HEX.accent1, 3: 'E8711A', 2: HEX.accent4, 1: HEX.accent3 };
  if (R) {
    pres.addSection({ title: 'Riskler' });
    const s4 = pres.addSlide({ masterName: 'ICERIK', sectionTitle: 'Riskler' });
    s4.addText(R.title, { placeholder: 'title' });
    R.stats.forEach(([v, l, sub, warn], i) => {
      const x = 0.5 + i * (sw + sg);
      s4.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 1.15, w: sw, h: 1.25, rectRadius: 0.08, fill: { color: C.background2 }, line: { type: 'none' }, objectName: 'Risk karti ' + (i + 1) });
      s4.addText(v, tb({ x: x + 0.18, y: 1.25, w: sw - 0.36, h: 0.55, fontSize: 28, bold: true, color: warn ? C.accent1 : C.text2, fit: 'shrink' }));
      s4.addText(l, tb({ x: x + 0.18, y: 1.8, w: sw - 0.36, h: 0.27, fontSize: 12, bold: true, color: C.text1 }));
      s4.addText(sub, tb({ x: x + 0.18, y: 2.06, w: sw - 0.36, h: 0.27, fontSize: 10, color: '6B7383', fit: 'shrink' }));
    });
    s4.addChart(pres.charts.BAR, ['Kritik', 'Yüksek', 'Orta', 'Düşük'].map((nm, k) => ({ name: nm, labels: R.byCo.map((c) => c.short), values: R.byCo.map((c) => c.lv[k]) })), {
      x: 0.5, y: 2.6, w: 5.6, h: 2.5, barDir: 'bar', barGrouping: 'stacked', chartColors: [LC[4], LC[3], LC[2], LC[1]],
      showTitle: true, title: 'Şirketlere göre açık riskler', titleFontSize: 12, titleColor: HEX.dk2, titleFontFace: '+mj-lt',
      showValue: true, dataLabelPosition: 'ctr', dataLabelColor: 'FFFFFF', dataLabelFontSize: 10, dataLabelFormatCode: '0;;;', dataLabelFontFace: '+mn-lt',
      catAxisLabelColor: '5A6272', catAxisLabelFontSize: 11, catAxisLabelFontFace: '+mn-lt', catAxisOrientation: 'maxMin',
      valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' },
      showLegend: true, legendPos: 'b', legendFontSize: 10, legendColor: '5A6272', legendFontFace: '+mn-lt', barGapWidthPct: 60, objectName: 'Risk grafigi' });
    s4.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 6.4, y: 2.6, w: 3.1, h: 2.5, rectRadius: 0.08, fill: { color: C.background2 }, line: { type: 'none' }, objectName: 'En yuksek riskler karti' });
    s4.addText('En yüksek riskler', tb({ x: 6.6, y: 2.72, w: 2.7, h: 0.3, fontSize: 13, bold: true, color: C.text2 }));
    const top = R.rows.slice(0, 3);
    s4.addText(top.length ? top.map((r, i) => ({ text: `${r.co}: ${r.risk} (${r.score})`, options: { bullet: true, breakLine: i < top.length - 1 } })) : [{ text: 'Açık risk bulunmuyor.' }],
      tb({ x: 6.6, y: 3.05, w: 2.75, h: 1.95, fontSize: 11, color: C.text1, paraSpaceAfter: 6, valign: 'top', fit: 'shrink', objectName: 'En yuksek riskler' }));
    s4.addNotes('Açık risk: durumu Açık ya da İzleniyor olan riskler. Alt kayıttaki risk bağlı olduğu ana proje ya da talep üzerinden sayılır. Skor = olasılık × etki.');

    const RR = 4, rn = Math.ceil(R.rows.length / RR), rper = Math.ceil(R.rows.length / (rn || 1)) || 1;
    for (let pi = 0; pi < rn; pi++) {
      const part = R.rows.slice(pi * rper, (pi + 1) * rper);
      const s = pres.addSlide({ masterName: 'ICERIK', sectionTitle: 'Riskler' });
      s.addText('Risk listesi: açıklama, önlem ve sorumlu' + (rn > 1 ? ` (${pi + 1}/${rn})` : ''), { placeholder: 'title' });
      const hdr = ['', 'Şirket', 'Proje / talep', 'Risk', 'Skor', 'Sorumlu', 'Önlem', 'Gözden geçirme'].map((t) => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: HEX.dk2 } } }));
      const rows = part.map((r, i) => {
        const f = { fill: { color: i % 2 ? HEX.lt2 : 'FFFFFF' } };
        return [
          { text: '●', options: { ...f, color: LC[r.lvl], align: 'center', fontSize: 14 } },
          { text: r.co, options: f },
          { text: r.rec, options: { ...f, fontSize: 9.5 } },
          { text: [{ text: r.risk, options: { bold: true, breakLine: !!r.desc } }, ...(r.desc ? [{ text: r.desc, options: { color: '5A6272', fontSize: 9 } }] : [])], options: f },
          { text: r.score, options: { ...f, bold: true, color: LC[r.lvl] === HEX.accent3 ? HEX.dk1 : LC[r.lvl], align: 'center' } },
          { text: r.owner, options: { ...f, color: r.owner === 'Atanmadı' ? HEX.accent1 : HEX.dk1 } },
          { text: r.mit, options: { ...f, fontSize: 9 } },
          { text: r.rev, options: { ...f, align: 'center', color: r.late ? HEX.accent1 : HEX.dk1 } },
        ];
      });
      s.addTable([hdr, ...rows], { x: 0.5, y: 1.15, w: 9, colW: [0.3, 0.75, 1.5, 2.4, 0.8, 0.95, 1.45, 0.85], fontSize: 10, color: HEX.dk1, rowH: [0.35, ...rows.map(() => 0.72)], valign: 'middle', margin: [0.03, 0.06, 0.03, 0.06], border: { type: 'solid', pt: 0.5, color: 'E2E5EA' }, autoPage: false, objectName: 'Risk tablosu' });
    }
  }

  const buf = await pres.write({ outputType: 'arraybuffer' });
  return applyTheme(buf);
}
