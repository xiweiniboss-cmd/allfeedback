// Run with "npm run test:taps" after "npx playwright install webkit".
// A listener on document alone can miss taps on non-interactive iOS content.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webkit } from 'playwright';

const browser=await webkit.launch({executablePath:process.env.WEBKIT});
try {
  for (const [theme,script,sprite] of [
    ['rossi','rossi-click.js','rossi-click'],
    ['closure','closure-motion.js','cl-pixel-click']
  ]) {
    const page=await browser.newPage({
      isMobile:true,hasTouch:true,viewport:{width:390,height:760}
    });
    try {
      const origin='https://test.invalid';
      await page.route('**/*',route=>{
        const {pathname}=new URL(route.request().url());
        if (pathname==='/') return route.fulfill({contentType:'text/html',body:
          `<!doctype html><html data-skin="${theme}">
           <meta name="viewport" content="width=device-width,initial-scale=1">
           <body style="min-height:700px"><h1>Heading</h1><textarea></textarea>
           <script src="/${script}"></script></body></html>`});
        if (![script,'closure-walk.svg'].includes(pathname.slice(1))) return route.abort();
        return route.fulfill({
          contentType:pathname.endsWith('.js')?'text/javascript':'image/svg+xml',
          body:readFileSync(new URL('../frontend'+pathname,import.meta.url))
        });
      });
      await page.goto(origin);
      // Observing DOM insertion avoids adding any extra gesture listeners.
      await page.evaluate(()=>{
        window.added=[];
        new MutationObserver(changes=>{
          for (const change of changes) for (const item of change.addedNodes)
            if (item.matches?.('.cl-pixel-click,.rossi-click')) window.added.push(item.className);
        }).observe(document.body,{childList:true});
      });
      await page.locator('h1').tap();
      await page.waitForFunction(()=>window.added.length>=1,null,{timeout:4000});
      await page.touchscreen.tap(260,390);
      await page.waitForFunction(()=>window.added.length>=2,null,{timeout:4000});
      await page.locator('textarea').tap();
      await page.waitForFunction(()=>window.added.length>=3,null,{timeout:4000});
      assert.deepEqual(await page.evaluate(()=>window.added),[sprite,sprite,sprite]);
      assert.equal(await page.evaluate(()=>document.activeElement.localName),'textarea');
      console.log(theme,'WebKit taps OK');
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
