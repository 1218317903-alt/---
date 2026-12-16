import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { createNotesServer } from './server.mjs';
import { NoteStore } from './store.mjs';

const playwrightModule = process.env.PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = await import(isAbsolute(playwrightModule) ? pathToFileURL(playwrightModule).href : playwrightModule);
const store = new NoteStore();
const server = createNotesServer(store);
let browser;

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const output = process.env.SCREENSHOT_DIR;
  if (output) await mkdir(output, { recursive: true });
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1160, height: 820 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.getByRole('button', { name: '新建文件夹' }).click();
  await page.getByLabel('文件夹名称').fill('软件工程');
  await page.getByRole('button', { name: '创建', exact: true }).click();
  await page.getByRole('heading', { name: '软件工程', exact: true }).waitFor();
  await page.getByRole('button', { name: '新建便签' }).click();
  const body = page.getByRole('textbox', { name: '便签正文' });
  const original = '软件工程课设\n整理需求编号并检查验收证据。';
  await body.fill(original);
  await page.route('**/api/notes/*', route => route.abort('failed'), { times: 1 });
  await page.getByRole('button', { name: '返回并保存' }).click();
  await page.getByText('无法连接便签服务，请确认服务运行后重试。').waitFor();
  assert.equal(await body.inputValue(), original);
  await page.getByRole('button', { name: '放弃修改并返回' }).waitFor();
  await page.getByRole('button', { name: '返回并保存' }).click();
  await page.getByRole('button', { name: /软件工程课设/ }).waitFor();
  assert.equal(await page.locator('.note-card').count(), 1);
  await page.route('**/api/notes?*', route => route.abort('failed'), { times: 1 });
  await page.getByRole('searchbox').fill('触发一次查询失败');
  await page.getByText('无法连接便签服务，请确认服务运行后重试。').waitFor();
  assert.equal(await page.locator('.note-card').count(), 1);
  await Promise.all([
    page.waitForResponse(response => response.url().includes('q=')),
    page.getByRole('searchbox').fill('验收证据'),
  ]);
  assert.equal(await page.locator('.note-card').count(), 1);
  if (output) await page.screenshot({ path: join(output, '01-返回后列表.png') });
  await page.getByRole('button', { name: /软件工程课设/ }).click();
  assert.equal(await body.inputValue(), original);
  if (output) await page.screenshot({ path: join(output, '02-正文已保存.png') });
  await page.getByRole('button', { name: '移入回收站' }).click();
  await page.getByRole('heading', { name: /还没有便签|没有匹配的便签/ }).waitFor();
  await page.getByRole('button', { name: '回收站', exact: true }).click();
  await page.getByRole('button', { name: /软件工程课设/ }).click();
  assert.equal(await body.getAttribute('readonly'), '');
  await page.getByRole('button', { name: '恢复便签' }).click();
  await page.getByRole('heading', { name: '回收站为空' }).waitFor();
  await page.getByRole('button', { name: '软件工程', exact: true }).click();
  await page.getByRole('button', { name: /软件工程课设/ }).waitFor();

  const mobile = await browser.newPage({ viewport: { width: 390, height: 780 } });
  mobile.on('pageerror', error => errors.push(error.message));
  await mobile.goto(url);
  await mobile.getByRole('button', { name: '新建便签' }).focus();
  await mobile.keyboard.press('Enter');
  const mobileBody = mobile.getByRole('textbox', { name: '便签正文' });
  await mobileBody.waitFor();
  assert.equal(await mobileBody.evaluate(element => element === document.activeElement), true);
  await mobileBody.fill('窄屏记录\n使用键盘保存');
  await mobile.getByRole('button', { name: '返回并保存' }).focus();
  await mobile.keyboard.press('Enter');
  await mobile.getByRole('button', { name: /窄屏记录/ }).waitFor();
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (output) await mobile.screenshot({ path: join(output, '03-窄屏便签.png') });
  await mobile.setViewportSize({ width: 1024, height: 780 });
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  const prototype = await browser.newPage();
  prototype.on('pageerror', error => errors.push(error.message));
  await prototype.goto(new URL('./prototype.html', import.meta.url).href);
  await prototype.getByRole('button', { name: '新建便签', exact: true }).click();
  await prototype.getByRole('textbox', { name: '便签正文' }).fill('原型演示');
  await prototype.getByRole('button', { name: '返回并保存' }).click();
  await prototype.getByRole('button', { name: /原型演示/ }).waitFor();
  assert.deepEqual(errors, []);
  console.log(`T-07 PASS · Chromium ${browser.version()} · failing request keeps text · desktop and 390px viewport · prototype`);
} finally {
  if (browser) await browser.close();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  store.close();
}
