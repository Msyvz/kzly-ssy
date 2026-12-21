// Kızılay Lojistik kurumsal görselleri (kizilaylojistik.com.tr'den alındı, uygulamaya gömülü)
import LOGO_SVG from './assets/logo.svg';
import LOGO_ICE from './assets/logo-ice.svg'; // kizilayicecek.com.tr (resmi logonun parçaları yatay dizildi)
import LOGO_BAR from './assets/logo-bar.svg'; // kizilaybarinmasistemleri.com.tr (resmi logonun parçaları yatay dizildi)
import LOGO_KSU from './assets/logo-ksu.svg'; // kizilaysu.com.tr
import crescent from './assets/crescent.webp';
import heroPhoto from './assets/hero-photo.webp';
import docsSvg from './assets/tech-docs.svg';
import searchSvg from './assets/tech-search.svg';
import tasksSvg from './assets/tech-tasks.svg';
import cloudSvg from './assets/tech-cloud.svg';

const svgUrl = (t) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(t.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim());
export const IMG = { crescent, heroPhoto, docs: svgUrl(docsSvg), search: svgUrl(searchSvg), tasks: svgUrl(tasksSvg), cloud: svgUrl(cloudSvg) };
// cls: 'lg-w' (koyu zemin, beyaz yazı) | 'lg-c' (açık zemin, lacivert yazı)
export const logo = (cls = 'lg-c') => LOGO_SVG.replace('<svg ', `<svg class="klogo ${cls}" `);

// grup şirketlerinin logoları (ref_prefix ile): SSY = Lojistik
export const CO_LOGOS = { SSY: LOGO_SVG, ICE: LOGO_ICE, BAR: LOGO_BAR, KSU: LOGO_KSU };
export const coLogo = (prefix, cls = 'lg-c') => (CO_LOGOS[prefix] || LOGO_SVG).replace('<svg ', `<svg class="klogo co-${String(prefix || 'SSY').toLowerCase()} ${cls}" `);
