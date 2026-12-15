import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
const r = await build({
  entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false,
  loader: { '.svg': 'text', '.webp': 'dataurl', '.png': 'dataurl' },
});
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const b64 = (f) => readFileSync(f).toString('base64');
const css = readFileSync('src/style.css', 'utf8').replace('__GEIST__', () => 'data:font/woff2;base64,' + b64('src/assets/geist.woff2'));
const head = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${b64('src/assets/favicon.svg')}">
<link rel="apple-touch-icon" href="data:image/png;base64,${b64('src/assets/apple-touch.png')}">`;
const html = readFileSync('src/index.html', 'utf8').replace('<!--HEAD-->', () => head).replace('/*CSS*/', () => css).replace('/*JS*/', () => js);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/Kzly_SSY.html', html);
console.log('dist/Kzly_SSY.html', (html.length / 1024).toFixed(0) + ' KB');
