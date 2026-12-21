// Kızılay Lojistik kurumsal görselleri (kizilaylojistik.com.tr'den alındı, uygulamaya gömülü)
import LOGO_SVG from './assets/logo.svg';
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
