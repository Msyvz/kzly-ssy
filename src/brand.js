// Kızılay Lojistik kurumsal görselleri (kizilaylojistik.com.tr'den alındı, uygulamaya gömülü)
import LOGO_SVG from './assets/logo.svg';
import crescent from './assets/crescent.webp';
import container from './assets/container.webp';
import forklift from './assets/forklift.webp';
import airplane from './assets/airplane.webp';
import worker from './assets/worker.webp';

export const IMG = { crescent, container, forklift, airplane, worker };
// cls: 'lg-w' (koyu zemin, beyaz yazı) | 'lg-c' (açık zemin, lacivert yazı)
export const logo = (cls = 'lg-c') => LOGO_SVG.replace('<svg ', `<svg class="klogo ${cls}" `);
