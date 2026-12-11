import { chromium } from 'playwright';
import fs from 'fs';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.goto('file://' + process.cwd() + '/dist/index.html');
for (const s of [192, 512]) {
  await page.setViewportSize({ width: s, height: s });
  await page.setContent(`<body style="margin:0">${fs.readFileSync('dist/icon.svg','utf8').replace('<svg ', `<svg width="${s}" height="${s}" `)}</body>`);
  await page.screenshot({ path: `dist/icon-${s}.png` });
}
await page.goto('file://' + process.cwd() + '/dist/index.html');
const svg = await page.evaluate(() => { const ex = newExam(); ex.title = 'LEMBAR JAWAB ASAS GASAL 2026/2027'; ex.mapel = 'Bahasa Korea'; ex.kelas = 'Kelas XI'; return sheetSVG(ex); });
await page.setContent(`<style>@page{size:A4;margin:0}body{margin:0}</style>${svg}`);
await page.pdf({ path: 'dist/lembar-jawaban-bahasa-korea-XI.pdf', format: 'A4', printBackground: true, margin: { top: 0, bottom: 0, left: 0, right: 0 } });
await page.setViewportSize({ width: 794, height: 1123 });
await page.setContent(`<style>body{margin:0}svg{width:794px;height:1123px}</style>${svg}`);
await page.screenshot({ path: '/tmp/sheet.png' });
await browser.close();
