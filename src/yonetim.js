// Yönetim Raporu sunumu (PowerPoint) — tarayıcıda üretilir. Veri app.js'te hazırlanır (yonPptData), burada yalnızca çizilir.
import pptxgen from 'pptxgenjs';
import JSZip from 'jszip';

const NAVY = '1D2A5B', RED = 'E01A22', GREEN = '2E9E5B', AMBER = 'E8A317', GREY = '8A91A0', LIGHT = 'F3F4F7', INK = '1F2433', LINE = 'DADDE5';
const TL = (n) => Math.round(n).toLocaleString('tr-TR') + ' ₺';
const slipT = (s) => (s == null ? '—' : { text: (s > 0 ? '+' : '') + s + ' gün', options: { color: s > 0 ? RED : GREEN, bold: true } });

// pptxgenjs klasör girdileri yazar; bazı bulut servisleri bu dosyaları açamıyor
async function tidy(blob) {
  const zip = await JSZip.loadAsync(blob);
  for (const name of Object.keys(zip.files)) if (zip.files[name].dir) delete zip.files[name];
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
}

export async function yonetimPptx(D) {
  const pres = new pptxgen();
  pres.layout = 'LAYOUT_16x9';
  pres.theme = { headFontFace: 'Calibri', bodyFontFace: 'Calibri' };
  pres.title = 'SSGY Yönetim Raporu';
  pres.company = 'Kızılay';
  const T = (o) => ({ margin: 0, isTextBox: true, fontFace: 'Calibri', color: INK, ...o });
  let no = 0;
  const foot = `${D.co} · Sistem ve Süreç Geliştirme Yönetimi · ${D.date}`;
  const slide = (title, sub) => {
    const s = pres.addSlide(); no++;
    s.background = { color: 'FFFFFF' };
    s.addText(title, T({ x: 0.5, y: 0.32, w: 9, h: 0.5, fontSize: 24, bold: true, color: NAVY }));
    if (sub) s.addText(sub, T({ x: 0.5, y: 0.8, w: 9, h: 0.3, fontSize: 12, color: GREY }));
    s.addText(foot, T({ x: 0.5, y: 5.25, w: 8, h: 0.22, fontSize: 9, color: GREY }));
    s.addText(String(no), T({ x: 9.0, y: 5.25, w: 0.5, h: 0.22, fontSize: 9, color: GREY, align: 'right' }));
    return s;
  };
  const kpi = (s, x, y, w, [val, label, note, c]) => {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h: 1.05, fill: { color: LIGHT }, line: { color: LIGHT }, rectRadius: 0.08 });
    s.addText(label, T({ x: x + 0.15, y: y + 0.1, w: w - 0.3, h: 0.22, fontSize: 10.5, color: GREY }));
    s.addText(val, T({ x: x + 0.15, y: y + 0.33, w: w - 0.3, h: 0.42, fontSize: 22, bold: true, color: { g: GREEN, a: AMBER, r: RED }[c] || NAVY }));
    if (note) s.addText(note, T({ x: x + 0.15, y: y + 0.76, w: w - 0.3, h: 0.22, fontSize: 9.5, color: GREY }));
  };
  const cell = (c, k) => {
    const fill = { color: k % 2 ? 'FFFFFF' : 'F8F9FB' };
    return c && typeof c === 'object' && c.text !== undefined ? { text: String(c.text), options: { fontSize: 9.5, fill, ...c.options } } : { text: String(c ?? ''), options: { fontSize: 9.5, fill } };
  };
  const table = (s, head, rows, o = {}) => {
    const hd = head.map((h) => ({ text: h, options: { bold: true, color: 'FFFFFF', fill: { color: NAVY }, fontSize: 10 } }));
    s.addTable([hd, ...rows.map((r, k) => r.map((c) => cell(c, k)))], { x: 0.5, y: 1.2, w: 9, fontFace: 'Calibri', color: INK, border: { type: 'solid', pt: 0.5, color: LINE }, margin: [3, 5, 3, 5], valign: 'middle', ...o });
  };
  const empty = (s, txt, y = 1.3) => s.addText(txt, T({ x: 0.5, y, w: 9, h: 0.4, fontSize: 13, color: GREY, italic: true }));
  const bullets = (s, items, o) => s.addText(items.map((t, k) => ({ text: t, options: { bullet: { indent: 14 }, breakLine: k < items.length - 1, paraSpaceAfter: 6 } })), T({ x: 0.5, y: 1.25, w: 9, h: 3.8, fontSize: 13, valign: 'top', ...o }));
  const more = (s, n, shown, y = 4.9) => { if (n > shown) s.addText(`+${n - shown} kayıt daha uygulamadaki raporda`, T({ x: 0.5, y, w: 9, h: 0.25, fontSize: 9.5, color: GREY, italic: true })); };
  const bar = (s, rows, o) => s.addChart(pres.charts.BAR, [{ name: o.name || 'Değer', labels: rows.map((r) => r[0]), values: rows.map((r) => r[1]) }], { barDir: 'bar', chartColors: [NAVY], showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 10, catAxisLabelFontSize: 10.5, valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, showLegend: false, catAxisOrientation: 'maxMin', catAxisLabelFontFace: 'Calibri', dataLabelFontFace: 'Calibri', ...o });

  // 1 kapak
  { const s = pres.addSlide(); no++; s.background = { color: NAVY };
    s.addShape(pres.shapes.RECTANGLE, { x: 0.6, y: 1.25, w: 0.9, h: 0.08, fill: { color: RED }, line: { color: RED } });
    s.addText('SSGY Yönetim Raporu', T({ x: 0.6, y: 1.45, w: 8.8, h: 0.8, fontSize: 40, bold: true, color: 'FFFFFF' }));
    s.addText('Projeler · Talepler · Gecikmeler · Bütçe ve Alımlar · Gelecek Planı', T({ x: 0.6, y: 2.3, w: 8.8, h: 0.4, fontSize: 16, color: 'D5D9E6' }));
    s.addText(`${D.co} · Rapor tarihi ${D.date} · Dönem: ${D.period}`, T({ x: 0.6, y: 3.0, w: 8.8, h: 0.35, fontSize: 13, color: 'D5D9E6' })); }

  // 2 yönetici özeti
  { const s = slide('Yönetici özeti', `${D.date} itibarıyla sistemdeki verilerden otomatik çıkarıldı`);
    D.kpi.forEach((k, i) => kpi(s, 0.5 + i * 2.3, 1.2, 2.1, k));
    if (D.hl.length) bullets(s, D.hl, { y: 2.45, h: 2.7, fontSize: 12.5 }); else empty(s, 'Bu dönem için öne çıkan bir konu yok.', 2.5); }

  // 3 portföy
  { const s = slide('Proje portföyü', `${D.projN} proje · durum dağılımı ve devam eden projeler`);
    if (D.status.length) bar(s, D.status, { x: 0.4, y: 1.15, w: 3.4, h: 3.9, name: 'Proje' });
    if (D.active.length) { table(s, ['Kod', 'Devam eden proje', 'İlerleme', 'Plan bitiş', 'İlk plana göre'], D.active.slice(0, 12).map((r) => [r[0], r[1], r[2], r[3], slipT(r[4])]), { x: 4.0, w: 5.5, colW: [1.05, 2.3, 0.65, 0.75, 0.75] }); more(s, D.active.length, 12); }
    else s.addText('Devam eden proje yok.', T({ x: 4.0, y: 1.3, w: 5.5, h: 0.4, fontSize: 13, color: GREY, italic: true })); }

  // 4 talepler
  { const s = slide('Talepler ve istekler', `${D.req.n} talep · dönemde ${D.req.nw} açıldı, ${D.req.done} tamamlandı · ${D.req.open} açık`);
    kpi(s, 0.5, 1.2, 2.1, [String(D.req.done), 'Dönemde tamamlanan', '', 'g']);
    kpi(s, 0.5, 2.4, 2.1, [D.req.cycle == null ? '—' : D.req.cycle + ' gün', 'Ortalama çözüm', 'başlangıçtan kapanışa', 'n']);
    kpi(s, 0.5, 3.6, 2.1, [String(D.req.open), 'Açık talep', '', 'a']);
    if (D.req.rows.length) { table(s, ['Kod', 'Açık talep', 'Durum', 'Açık (gün)', 'Bekleme / sonraki adım'], D.req.rows.slice(0, 10), { x: 2.8, w: 6.7, colW: [0.85, 2.55, 0.85, 0.7, 1.75] }); more(s, D.req.rows.length, 10); }
    else s.addText('Açık talep yok.', T({ x: 2.8, y: 1.3, w: 6.7, h: 0.4, fontSize: 13, color: GREY, italic: true })); }

  // 5 gecikme analizi
  { const s = slide('Gecikme analizi – tarihçeden', 'Dönemde WBS tarihleri ertelenen projeler ve yazılan sebepler (otomatik kaydırmalar hariç)');
    if (D.delays.length) { table(s, ['Proje', 'İlk plana göre', 'Erteleme', 'Etkilenen görev', 'Belirtilen sebep'], D.delays.slice(0, 8).map((r) => [r[0], slipT(r[1]), r[2], r[3], r[4]]), { colW: [2.4, 0.95, 0.75, 0.9, 4.0] }); more(s, D.delays.length, 8, 4.6); }
    else empty(s, 'Bu dönemde elle yapılmış erteleme yok.');
    if (D.noReason) s.addText(`Bu dönemde ${D.noReason} tarih değişikliği sebep yazılmadan yapıldı. Değişiklik sebebinin yazılması raporun kalitesini artırır.`, T({ x: 0.5, y: 4.85, w: 9, h: 0.3, fontSize: 10.5, color: GREY, italic: true })); }

  // 6 bekleme ve kritik konular
  { const s = slide('Bekleme nedenleri ve kritik konular', `${D.waiting.length} iş yanıt / karar bekliyor · ${D.lateA} aksiyon gecikmede · ${D.lateW} WBS görevi gecikmede`);
    if (D.waiting.length) { table(s, ['Kayıt', 'Neyi / kimi bekliyor'], D.waiting.slice(0, 9), { w: 4.35, colW: [2.35, 2.0] }); more(s, D.waiting.length, 9); }
    else s.addText('Dışarıdan yanıt bekleyen iş yok.', T({ x: 0.5, y: 1.3, w: 4.35, h: 0.4, fontSize: 12, color: GREY, italic: true }));
    s.addText('Gecikme / sorun bildiren yazışmalar', T({ x: 5.05, y: 1.2, w: 4.45, h: 0.28, fontSize: 12, bold: true, color: NAVY }));
    if (D.crit.length) s.addText(D.crit.map((t, k) => ({ text: t, options: { bullet: { indent: 12 }, breakLine: k < D.crit.length - 1, paraSpaceAfter: 5 } })), T({ x: 5.05, y: 1.52, w: 4.45, h: 3.55, fontSize: 10.5, valign: 'top' }));
    else s.addText('Bu dönemde işaretlenmiş yazışma yok.', T({ x: 5.05, y: 1.55, w: 4.45, h: 0.3, fontSize: 11, color: GREY, italic: true })); }

  // 7 kararlar
  { const s = slide('Bu dönem alınan kararlar', 'Yazışmalarda “karar” veya “onay” olarak işaretlenen e-postalardan');
    if (D.decisions.length) { table(s, ['Tarih', 'Kayıt', 'Karar'], D.decisions.slice(0, 7), { colW: [0.9, 1.1, 7.0] }); more(s, D.decisions.length, 7); }
    else empty(s, 'Bu dönemde karar olarak işaretlenmiş yazışma yok.'); }

  // 8 harcama dağılımı
  { const s = slide('Harcamaların dağılımı', D.costTot ? `Dönemde gerçekleşen toplam ${TL(D.costTot)} · masraf merkezlerine dağıtılmış tutarlar` : 'Dönemde gerçekleşen maliyet kaydı yok');
    if (D.byCat.length) bar(s, D.byCat, { x: 0.3, y: 1.15, w: 4.3, h: 3.9, name: 'Tutar', dataLabelFormatCode: '#,##0 "₺"' });
    if (D.byPrj.length) table(s, ['Proje / talep', 'Tutar', 'Pay'], D.byPrj.map((r) => [r[0], { text: TL(r[1]), options: { align: 'right' } }, { text: '%' + Math.round((r[1] / D.costTot) * 100), options: { align: 'right' } }]), { x: 4.8, w: 4.7, colW: [2.9, 1.2, 0.6] }); }

  // 9 alımlar
  { const s = slide('Alımlar – en büyük kalemler', 'Donanım, lisans, bakım ve geliştirme harcamaları (dönem)');
    if (D.topItems.length) table(s, ['Kalem', 'Tür', 'Kayıt', 'Tutar'], D.topItems.map((r) => [r[0], r[1], r[2], { text: TL(r[3]), options: { align: 'right' } }]), { colW: [4.2, 1.5, 1.6, 1.7] });
    else empty(s, 'Bu dönemde alım kaydı yok.'); }

  // 10 sözleşmeler ve tekrarlayan giderler
  { const s = slide('Sözleşmeler ve yenilemeler', 'Önümüzdeki 12 ayda biten sözleşmeler ve yıllık tekrarlayan giderler');
    let y = 1.2;
    if (D.ctr.length) { const rows = D.ctr.slice(0, 4); table(s, ['Sözleşme', 'Bitiş', 'Bildirim son günü', 'Yıllık tutar', 'Kalan gün'], rows.map((r) => [r[0], r[1], r[2], r[3], { text: r[4] + ' gün', options: { bold: true, color: r[4] <= 180 ? AMBER : INK } }]), { colW: [3.2, 1.2, 1.5, 1.6, 1.5] }); y += 0.3 * (rows.length + 1) + 0.35; }
    else { empty(s, '12 ay içinde biten sözleşme yok.', y); y += 0.6; }
    s.addText(`Yıllık tekrarlayan giderler – toplam ${TL(D.yearlyTot)}`, T({ x: 0.5, y, w: 9, h: 0.3, fontSize: 13, bold: true, color: NAVY }));
    if (D.yearly.length) table(s, ['Kalem', 'Kayıt', 'Yıllık tutar'], D.yearly.slice(0, 6).map((r) => [r[0], r[1], { text: TL(r[2]), options: { align: 'right' } }]), { y: y + 0.35, colW: [4.0, 3.3, 1.7] }); }

  // 11 riskler (varsa)
  if (D.risks.rows.length) { const s = slide('Riskler', `Açık riskler: ${D.risks.lv[0]} kritik · ${D.risks.lv[1]} yüksek · ${D.risks.lv[2]} orta · ${D.risks.lv[3]} düşük`);
    table(s, ['Risk', 'Skor', 'Sorumlu', 'Önlem'], D.risks.rows, { colW: [3.0, 1.2, 1.5, 3.3] }); }

  // 12 önümüzdeki 90 gün
  { const s = slide('Önümüzdeki 90 gün', 'Kilometre taşları, proje ve talep bitişleri, sözleşme tarihleri');
    if (D.next.length) { table(s, ['Tarih', 'Tür', 'Kayıt', 'Açıklama'], D.next.slice(0, 11), { colW: [1.0, 1.3, 1.3, 5.4] }); more(s, D.next.length, 11, 4.55); }
    else empty(s, '90 gün içinde planlı bir tarih yok.');
    if (D.notStarted.length) s.addText(`Başlamayı bekleyen ${D.notStarted.length} proje: ${D.notStarted.slice(0, 5).join(', ')}${D.notStarted.length > 5 ? '…' : ''}`, T({ x: 0.5, y: 4.8, w: 9, h: 0.35, fontSize: 10.5, color: GREY })); }

  // 13 yönetimden beklenenler
  { const s = slide('Yönetimden beklenen karar ve destek', 'Bekleme kayıtları, tıkalı işler, yazışmalar ve sözleşme tarihlerinden');
    if (D.need.length) bullets(s, D.need, { fontSize: D.need.length > 5 ? 12 : 13 }); else empty(s, 'Yönetim kararı bekleyen konu yok.'); }

  // 14 veri eksikleri
  if (D.gaps.length) { const s = slide('Raporu güçlendirmek için eksik bilgiler', 'Bu eksikler giderildikçe rapordaki sayılar daha güvenilir olur');
    table(s, ['Eksik', 'Adet', 'Etkisi'], D.gaps, { colW: [3.6, 1.2, 4.2] }); }

  return tidy(await pres.write({ outputType: 'blob' }));
}
