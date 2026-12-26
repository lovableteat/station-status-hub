const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const {chromium}=createRequire(path.resolve(process.env.AUDIT_QA_DIR||'../qa-tools','package.json'))('playwright');
const evidence=path.resolve(process.env.CIRCUIT_AI_EVIDENCE_DIR||'../circuit-pdf-ai-review-evidence');
// 2026-11-25: what the model adds is its reading of the picture, listed for reference with this prefix and never counted.
const findingTitle='參考：AI 補充：CON2A A1 差分 P/N 名稱不同';
const chipName=number=>new RegExp(`^查看比對版第 ${number} 頁：`);
// Red is only what must be fixed (owner 2026-12-04: 「如果是必修的幫我用紅色框，如果只是參考的或者不確定的那你就保持灰色就好」).
const RED='rgb(225, 29, 72)',GREY='rgb(100, 116, 139)',GREEN='rgb(22, 163, 74)';
// The site turns every transition into 0.01 ms under reduced motion, so a colour is read once it has settled.
async function settles(read,expected,message){const end=Date.now()+10000;let last;while(Date.now()<end){last=await read();if(JSON.stringify(last)===JSON.stringify(expected))return;await new Promise(resolve=>setTimeout(resolve,100));}assert.deepEqual(last,expected,message);}
const resultHeading=(working,official)=>({name:new RegExp(`^比對版第 ${working} 頁 · 基準版第 ${official} 頁`)});
// 本機比對 lists the renamed net first (F1: 字改了：PCIE_RX_P → PCIE_RX_N); the model's own findings follow as F2…F4.
const findingMarker=(region, side)=>region.getByRole('button',{name:`${side} F2：${findingTitle}`,exact:true});

async function verifyAnnotations(dialog,page,width) {
  const region=dialog.getByRole('region',{name:'AI 圖面標註',exact:true});
  const baseline=findingMarker(region,'基準版');
  const working=findingMarker(region,'比對版');
  await baseline.waitFor();
  await working.waitFor();
  const unclear=region.getByRole('button',{name:'比對版 F4：參考：AI 補充：A1 接點需確認',exact:true});
  await unclear.waitFor();
  assert.equal(await baseline.getAttribute('data-certainty'),'suspected');
  assert.equal(await unclear.getAttribute('data-certainty'),'unclear');
  for(const marker of [baseline,working]) {
    const placement=await marker.evaluate(node=>{
      const rect=node.getBoundingClientRect(), canvas=node.parentElement.querySelector('canvas').getBoundingClientRect();
      return {
        error:Math.max(Math.abs(rect.left-canvas.left-canvas.width*.125),Math.abs(rect.top-canvas.top-canvas.height*.283),
          Math.abs(rect.width-canvas.width*.15),Math.abs(rect.height-canvas.height*.058)),
        labelOverlaps:node.firstElementChild.getBoundingClientRect().bottom>rect.top+2,
      };
    });
    assert.ok(placement.error<=1.1,`annotation coordinate error ${placement.error}px at viewport ${width}px`);
    assert.equal(placement.labelOverlaps,false);
  }
  // 2026-11-24 (「標註的方式、範圍、顏色不夠清楚」): the whole area is outlined just outside its edge in magenta, a colour
  // schematics do not use; 證據不足 is the same outline dashed and untinted, so what is under it stays readable.
  const outline=node=>{const mark=getComputedStyle(node,'::before'),box=node.getBoundingClientRect(),around=parseFloat(mark.width);return {style:mark.borderTopStyle,colour:mark.borderTopColor,tinted:mark.backgroundColor!=='rgba(0, 0, 0, 0)',outside:around>box.width};};
  // 2026-11-25: what the model adds is for reference (never counted), so it is outlined in the grey of reference marks.
  assert.deepEqual(await unclear.evaluate(outline),{style:'dashed',colour:'rgb(100, 116, 139)',tinted:false,outside:true});
  assert.deepEqual(await baseline.evaluate(outline),{style:'dashed',colour:'rgb(100, 116, 139)',tinted:false,outside:true});
  assert.equal(await region.getByRole('button',{name:/^(基準版|比對版) F3：/}).count(),0);
  assert.equal(await region.getByRole('button',{name:/^(基準版|比對版) F1：字改了：PCIE_RX_P → PCIE_RX_N$/}).count(),2,'the difference found without AI is boxed on both drawings');
  assert.equal(await region.getByText('位置未能確認',{exact:true}).count(),2);
  assert.ok((await region.innerText()).includes('元件／接腳名稱'));
  const first=dialog.locator('.circuit-pdf-ai-finding').nth(1);
  await baseline.scrollIntoViewIfNeeded();
  assert.deepEqual(await tagsApart(dialog),[]);
  await page.screenshot({path:path.join(evidence,`annotations-${width}.png`)});
  if(width<768) {
    await working.scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(evidence,`annotations-working-${width}.png`)});
    await working.locator('span').first().tap();
  } else await working.locator('span').first().click(); // only the number tag takes clicks (2026-11-23)
  await first.locator('textarea').waitFor();
  assert.equal(await first.getAttribute('open'),'');
}

async function runSelectedBatch(browser,origin,width) {
  const context=await browser.newContext({viewport:{width,height:884},isMobile:width<768,hasTouch:width<768,reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/?allPages');
    await page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}).click();
    const dialog=page.getByTestId('circuit-pdf-ai-review');
    await dialog.getByRole('combobox',{name:'AI 初審服務',exact:true}).selectOption('qa-vision');
    const selection=dialog.getByRole('textbox',{name:'指定比對頁碼',exact:true});
    const submit=dialog.getByRole('button',{name:'比對指定頁面',exact:true});
    assert.equal(await submit.isDisabled(),true);
    await selection.fill('1, 6');
    assert.equal(await selection.getAttribute('aria-invalid'),'true');
    assert.equal(await submit.isDisabled(),true);
    assert.match(await selection.evaluate(node=>node.getAttribute('aria-describedby')?.split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' ')??''),/比對版只有 5 頁，請填 1 到 5 之間的頁碼/);
    assert.equal(await page.evaluate(()=>window.__circuitAiQA.calls.length),0);

    await selection.fill('5');
    assert.equal(await submit.isDisabled(),true,'selection needs a page with a baseline counterpart');
    await selection.fill('1、3–5，3');
    assert.notEqual(await selection.getAttribute('aria-invalid'),'true');
    assert.equal(await submit.isEnabled(),true);
    assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    await page.screenshot({path:path.join(evidence,`selected-range-${width}.png`)});
    await page.evaluate(()=>window.__circuitAiQA.failPages=[3]);
    if(width<768)await submit.tap();else await selection.press('Enter');
    const progress=dialog.getByRole('region',{name:'指定頁面比對進度',exact:true});
    const pageResult=number=>progress.getByRole('button',{name:chipName(number)});
    await progress.getByRole('button',{name:'繼續未完成頁面',exact:true}).waitFor();
    // 2026-12-02 「第二次比對的時候是部分的…其他的頁面會直接消失」: a page the selected run left stays listed, marked as not part of it.
    assert.equal(await pageResult(2).getAttribute('data-run'),'earlier');
    assert.equal(await pageResult(2).getAttribute('data-status'),'pending');
    const run=dialog.getByRole('region',{name:'這次比對的結果',exact:true});
    await run.getByRole('heading',{name:'這次比對：第 1、3、4 頁（3 頁）',exact:true}).waitFor();
    assert.match(await run.innerText(),/第 3 頁\s*比對失敗：AI 的回答看不懂/);
    assert.equal(await pageResult(3).getAttribute('data-status'),'failed');
    assert.equal(await pageResult(5).getAttribute('data-status'),'unmatched');
    assert.equal(await pageResult(5).isDisabled(),true);
    assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.saveRecords.map(({workingPage})=>workingPage).sort()),[1,4]);

    await page.evaluate(()=>window.__circuitAiQA.failPages=[]);
    await progress.getByRole('button',{name:'繼續未完成頁面',exact:true}).click();
    await progress.getByText('指定頁面比對已結束',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.calls.map(call=>call.target.workingPage).sort()),[1,3,3,3,4],'the failing page was retried once by itself, then once more on 繼續');
    assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.saveRecords.map(({workingPage,officialPage})=>[workingPage,officialPage]).sort()),[[1,2],[3,4],[4,5]]);
    await pageResult(3).click();
    await dialog.getByRole('heading',resultHeading(3,4)).waitFor();
    assert.match(await pageResult(3).innerText(),/這次新比對/,'the page compared again shows it is this run’s result');
    assert.match(await pageResult(1).innerText(),/沿用先前結果|這次新比對/);
    assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.loads),[3]);
    await page.screenshot({path:path.join(evidence,`selected-results-${width}.png`)});
    assert.deepEqual(errors,[]);
    return {width,checks:['invalid range cannot submit','selected pages deduplicated and mapped to baseline','a failing page is retried by itself before it is marked failed','resume retries only failed selected page','persisted selected result can be opened']};
  } finally {
    await context.close();
  }
}

async function runParallelBatch(browser,origin,width) {
  const context=await browser.newContext({viewport:{width,height:884},isMobile:width<768,hasTouch:width<768,reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/?allPages');
    await page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}).click();
    const dialog=page.getByTestId('circuit-pdf-ai-review');
    const progress=dialog.getByRole('region',{name:'全部頁面比對進度'});
    const status=(number)=>progress.getByRole('button',{name:chipName(number)}).getAttribute('data-status');
    await dialog.getByRole('combobox',{name:'AI 初審服務',exact:true}).selectOption('qa-vision');
    await page.evaluate(()=>window.__circuitAiQA.mode='hold');
    await dialog.getByRole('button',{name:'全部頁面比對',exact:true}).click();
    await page.waitForFunction(()=>Object.keys(window.__circuitAiQA.held??{}).length>=3);
    await progress.getByText(/正在比對第 1、2、3 頁/).waitFor();
    assert.deepEqual(await page.evaluate(()=>Object.keys(window.__circuitAiQA.held)),['1','2','3']);
    assert.equal(await status(4),'pending');
    assert.equal(await status(5),'unmatched');
    assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    await page.screenshot({path:path.join(evidence,`parallel-three-pages-${width}.png`)});

    await page.evaluate(()=>window.__circuitAiQA.held[2]());
    await page.waitForFunction(()=>window.__circuitAiQA.saves===1&&Boolean(window.__circuitAiQA.held[4]));
    assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.saveRecords.map(({workingPage})=>workingPage)),[2]);
    assert.deepEqual(await page.evaluate(()=>Object.keys(window.__circuitAiQA.held)),['1','3','4']);
    assert.equal(await status(2),'complete');
    await dialog.getByRole('button',{name:'停止全部比對',exact:true}).click();
    const resume=dialog.getByRole('button',{name:'繼續未完成頁面',exact:true});
    await resume.waitFor();
    assert.equal(await page.evaluate(()=>Object.keys(window.__circuitAiQA.held).length),0);
    assert.equal(await status(1),'pending');
    assert.equal(await status(3),'pending');
    assert.equal(await status(4),'pending');
    assert.equal(await page.evaluate(()=>window.__circuitAiQA.saves),1);

    await page.evaluate(()=>{window.__circuitAiQA.mode='normal';window.__circuitAiQA.failPages=[3]});
    await resume.click();
    await progress.getByText('部分頁面還沒完成',{exact:true}).waitFor();
    assert.equal(await status(3),'failed');
    assert.equal(await status(4),'complete');
    assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.saveRecords.map(({workingPage})=>workingPage).sort()),[1,2,4]);
    await page.evaluate(()=>window.__circuitAiQA.failPages=[]);
    await resume.click();
    await progress.getByText('全部頁面比對已結束',{exact:true}).waitFor();
    assert.equal(await status(3),'complete');
    const calls=await page.evaluate(()=>window.__circuitAiQA.calls.map(call=>call.target.workingPage));
    assert.equal(calls.filter(page=>page===2).length,1);
    assert.ok(!calls.includes(5));
    assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.saveRecords.map(({workingPage,officialPage})=>[workingPage,officialPage]).sort()),[[1,2],[2,3],[3,4],[4,5]]);
    assert.deepEqual(errors,[]);
    return {width,checks:['three concurrent matched pairs with fourth pending','out-of-order result saves independently','cancel resets active pages and preserves saved report','resume skips saved and unmatched and retries failed page']};
  } finally {
    await context.close();
  }
}


// 2026-11-19: compare in the browser first; identical pages never reach the AI, nothing is done twice, failures retry
// by themselves, a dropped connection waits, repeated failures stop the batch, and the result is a report.
async function runLocalFirst(browser,origin,width) {
  const phone=width<768;
  const context=await browser.newContext({viewport:{width,height:884},isMobile:phone,hasTouch:phone,reducedMotion:'reduce',acceptDownloads:true});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(30000);
    await page.goto(origin+'/?sameSheets');
    await page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}).click();
    const dialog=page.getByTestId('circuit-pdf-ai-review');
    await dialog.getByRole('combobox',{name:'AI 初審服務',exact:true}).selectOption('qa-vision');
    const all=dialog.getByRole('button',{name:'全部頁面比對',exact:true});
    const progress=dialog.getByRole('region',{name:'全部頁面比對進度'});
    const finished=()=>progress.getByText('全部頁面比對已結束',{exact:true}).waitFor();
    const chip=number=>progress.getByRole('button',{name:chipName(number)});
    const qa=fn=>page.evaluate(fn);
    const top=()=>dialog.locator('.circuit-pdf-ai-body').evaluate(node=>{node.scrollTop=0;});

    await all.click();await finished();
    assert.deepEqual(await qa(()=>window.__circuitAiQA.calls.map(call=>call.target.workingPage).sort()),[2,5],'only the sheets that differ are sent to the AI');
    assert.deepEqual(await qa(()=>window.__circuitAiQA.saveRecords.map(row=>[row.workingPage,row.source]).sort()),[[1,'local'],[2,'ai'],[3,'local'],[4,'local'],[5,'ai'],[6,'local']]);
    assert.match(await progress.getByRole('status').innerText(),/已比對 6／6 頁 · 兩版相同 4 · 檢查 2 頁/);
    assert.match(await progress.getByRole('status').innerText(),/本次 AI 用量約 9,160 tokens/);
    assert.equal(await chip(1).getAttribute('data-outcome'),'identical');assert.match(await chip(1).innerText(),/兩版相同/);
    assert.equal(await chip(2).getAttribute('data-outcome'),'different');assert.match(await chip(2).innerText(),/檢查 \d/);
    assert.equal(await chip(2).getAttribute('data-severity'),'check');
    await page.screenshot({path:path.join(evidence,`local-first-${width}.png`)});

    // Nothing is compared, paid for or stored twice.
    await all.click();await finished();
    assert.equal(await qa(()=>window.__circuitAiQA.calls.length),2);assert.equal(await qa(()=>window.__circuitAiQA.saves),6);assert.ok(await qa(()=>window.__circuitAiQA.loadAll)>=2);


    // The renamed net is one difference with its place, in front of what the model added.
    if(phone)await chip(2).tap();else await chip(2).click();
    await dialog.getByRole('heading',resultHeading(2,2)).waitFor();
    assert.match(await dialog.locator('.circuit-pdf-ai-results > header .circuit-pdf-ai-result-summary').innerText(),/^電腦比對（沒用 AI）：這一頁有 1 個地方不一樣（字改了 1 個）。.*AI 說明：/s);
    assert.match(await dialog.locator('.circuit-pdf-ai-finding summary').first().innerText(),/F1 · 字改了：NET_2 → NET_2_NEW/);
    // 2026-12-04: a page with only 必須檢查 is grey (its chip's edge, its result label, the finding row's edge). Judged 有問題
    // the row and the label turn red at once and the chip once it is saved; judged 只是資訊 the row is green and, saved, the
    // page is green; back to 待判定 everything is grey again. An identical page stays green.
    const pressOn=locator=>phone?locator.tap():locator.click();
    const row=()=>dialog.locator('.circuit-pdf-ai-finding').first();
    const look=async()=>({chip:await chip(2).evaluate(node=>[node.hasAttribute('data-fix'),getComputedStyle(node).boxShadow]),
      label:await dialog.locator('.circuit-pdf-ai-result-label').evaluate(node=>[node.hasAttribute('data-fix'),node.hasAttribute('data-severity')?getComputedStyle(node).backgroundColor:'no level']),
      finding:await row().evaluate(node=>[node.hasAttribute('data-fix'),node.hasAttribute('data-seen'),getComputedStyle(node).borderLeftColor])});
    const greyLook={chip:[false,`${GREY} 4px 0px 0px 0px inset`],label:[false,GREY],finding:[false,false,GREY]};
    await settles(look,greyLook,'only 必須檢查: grey');
    assert.equal(await chip(1).evaluate(node=>getComputedStyle(node).boxShadow),`${GREEN} 4px 0px 0px 0px inset`,'an identical page is green');
    const findingTitleButton=dialog.locator('.circuit-pdf-ai-finding summary > b').first();
    const decide=words=>pressOn(dialog.getByRole('group',{name:'F1 判定'}).getByRole('button',{name:words,exact:true}));
    const save=()=>pressOn(dialog.getByRole('button',{name:'儲存判定',exact:true}));
    await pressOn(findingTitleButton);
    await decide('有問題');
    await dialog.locator('.circuit-pdf-ai-finding[data-fix]').first().waitFor();
    // The page's chip shows what is saved: still grey until 儲存判定, then red.
    await settles(look,{chip:[false,`${GREY} 4px 0px 0px 0px inset`],label:[true,RED],finding:[true,false,RED]},'judged 有問題 (not saved yet): the row and the label are red');
    await save();
    await settles(look,{chip:[true,`${RED} 4px 0px 0px 0px inset`],label:[true,RED],finding:[true,false,RED]},'judged 有問題 and saved: the chip is red too');
    await decide('只是資訊');
    await dialog.locator('.circuit-pdf-ai-finding[data-seen]').first().waitFor();
    await save();
    await settles(look,{chip:[false,`${GREEN} 4px 0px 0px 0px inset`],label:[false,'no level'],finding:[false,true,GREEN]},'judged 只是資訊 and saved: the row and the page are green');
    // The pictures of a finding judged 只是資訊 still open both drawings on it (2026-12-26). What is settled is left off these
    // drawings, and that took away the one asked for too: they opened on the middle of the page at 100 %, with no box and
    // nothing chosen. It is kept now: its box in the green of what was looked at, its plain number, chosen and in view.
    const seenCrop=row().locator('.circuit-finding-crop').nth(1);
    await seenCrop.scrollIntoViewIfNeeded();await seenCrop.locator('img').waitFor();
    await pressOn(seenCrop);
    const seenZoom=page.getByTestId('circuit-pdf-ai-zoom');
    await seenZoom.waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-testid="circuit-pdf-ai-zoom"] output')?.textContent==='300%',null,{timeout:10000}).catch(()=>assert.fail('the drawings open large on the finding judged 只是資訊'));
    const seenBox=seenZoom.getByRole('button',{name:/^放大圖 比對版 F1：/});
    await seenBox.waitFor();
    assert.deepEqual(await seenBox.evaluate(node=>({chosen:node.getAttribute('aria-pressed'),seen:node.hasAttribute('data-seen'),fix:node.hasAttribute('data-fix'),line:getComputedStyle(node,'::before').borderTopColor,style:getComputedStyle(node,'::before').borderTopStyle,tag:node.querySelector('span').textContent,tagColour:getComputedStyle(node.querySelector('span')).backgroundColor})),
      {chosen:'true',seen:true,fix:false,line:GREEN,style:'solid',tag:'F1',tagColour:'rgb(21, 128, 61)'},'its box is chosen, green, and carries its plain number');
    await page.waitForFunction(()=>{const box=document.querySelector('[data-testid="circuit-pdf-ai-zoom"] .circuit-pdf-ai-zoom-pane[data-side="working"] .circuit-pdf-ai-annotation-box[data-selected="true"]'),view=box?.closest('.circuit-pdf-ai-zoom-scroll');if(!box||!view)return false;const a=box.getBoundingClientRect(),b=view.getBoundingClientRect();return a.left>=b.left&&a.right<=b.right&&a.top>=b.top&&a.bottom<=b.bottom;},null,{timeout:10000});
    const seenJump=seenZoom.getByRole('navigation',{name:'跳到差異'}).getByRole('button',{name:/F1/});
    assert.deepEqual(await seenJump.evaluate(node=>[node.getAttribute('aria-pressed'),node.hasAttribute('data-seen'),getComputedStyle(node.querySelector('b')).backgroundColor,node.querySelector('b').textContent]),['true',true,'rgb(21, 128, 61)','F1'],'it is in 跳到差異 as well, in green');
    assert.match(await seenZoom.locator('.circuit-pdf-ai-zoom-detail').innerText(),/NET_2_NEW[\s\S]*已看過 · 判定只是資訊/,'what it is about, and that it was looked at');
    assert.equal(await seenZoom.locator('.circuit-pdf-ai-zoom-detail > small').evaluate(node=>getComputedStyle(node).color),'rgb(74, 222, 128)','said in green, not in the colour of what still waits');
    assert.ok(await seenZoom.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    await page.screenshot({path:path.join(evidence,`zoom-seen-${width}.png`)});
    await pressOn(seenZoom.getByRole('button',{name:'關閉放大檢視',exact:true}));
    await seenZoom.waitFor({state:'hidden'});
    // Opened as a whole (not for one finding), the drawings leave what is settled out, as before.
    await pressOn(dialog.getByRole('button',{name:'放大檢視兩版',exact:true}));
    await seenZoom.waitFor();
    await page.waitForFunction(count=>document.querySelectorAll('[data-testid="circuit-pdf-ai-zoom"] canvas:not([hidden])').length===count,phone?1:2);
    assert.equal(await seenZoom.locator('.circuit-pdf-ai-annotation-box[data-seen]').count(),0,'nothing settled is drawn when the drawings are opened as a whole');
    assert.equal(await seenZoom.getByRole('button',{name:/^放大圖 (基準版|比對版) F1：/}).count(),0,'the settled finding has no box there');
    assert.equal(await seenZoom.getByRole('navigation',{name:'跳到差異'}).getByRole('button',{name:/F1/}).count(),0,'and is not in 跳到差異');
    await pressOn(seenZoom.getByRole('button',{name:'關閉放大檢視',exact:true}));
    await seenZoom.waitFor({state:'hidden'});
    await decide('待判定');
    await dialog.locator('.circuit-pdf-ai-finding[data-seen]').waitFor({state:'detached'});
    await save();
    await settles(look,greyLook,'back to 待判定 and saved: grey again');
    await pressOn(findingTitleButton);
    await dialog.locator('.circuit-pdf-ai-finding[open]').waitFor({state:'detached'});

    // 放大檢視: both versions large; choosing a difference zooms to it.
    await dialog.getByRole('button',{name:'放大檢視兩版',exact:true}).click();
    const zoom=page.getByTestId('circuit-pdf-ai-zoom');
    await zoom.waitFor();
    await page.waitForFunction(count=>document.querySelectorAll('[data-testid="circuit-pdf-ai-zoom"] canvas:not([hidden])').length===count,phone?1:2);
    assert.equal(await zoom.getByRole('group',{name:'顯示哪一版'}).getByRole('button',{pressed:true}).innerText(),phone?'比對版':'兩版並排');
    assert.equal(await zoom.locator('output').innerText(),'100%');
    const jump=zoom.getByRole('navigation',{name:'跳到差異'}).getByRole('button',{name:/F1/});
    if(phone)await jump.tap();else await jump.click();
    await page.waitForFunction(()=>document.querySelector('[data-testid="circuit-pdf-ai-zoom"] output').textContent==='300%');
    await zoom.getByRole('button',{name:/^放大圖 比對版 F1：/}).waitFor();
    assert.equal(await zoom.getByRole('button',{name:/^放大圖 比對版 F1：/}).getAttribute('aria-pressed'),'true');
    await page.waitForFunction(()=>{const box=document.querySelector('[data-testid="circuit-pdf-ai-zoom"] .circuit-pdf-ai-zoom-pane[data-side="working"] .circuit-pdf-ai-annotation-box[data-selected="true"]'),view=box?.closest('.circuit-pdf-ai-zoom-scroll');if(!box||!view)return false;const a=box.getBoundingClientRect(),b=view.getBoundingClientRect();return a.left>=b.left&&a.right<=b.right&&a.top>=b.top&&a.bottom<=b.bottom;},null,{timeout:10000});
    // The drawing itself is redrawn larger than its pane, not just relabelled 300 %.
    await page.waitForFunction(()=>{const sheet=document.querySelector('[data-testid="circuit-pdf-ai-zoom"] .circuit-pdf-ai-zoom-pane[data-side="working"] .circuit-pdf-ai-zoom-sheet'),view=sheet?.parentElement;return Boolean(sheet&&view&&sheet.getBoundingClientRect().width>view.clientWidth*1.8);},null,{timeout:10000});
    assert.match(await zoom.locator('.circuit-pdf-ai-zoom-detail').innerText(),/NET_2_NEW/);
    assert.ok(await zoom.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    assert.deepEqual(await tagsApart(zoom),[],'the tags of the renamed net and the changed wire around it do not cover each other');
    await page.screenshot({path:path.join(evidence,`zoom-${width}.png`)});
    await zoom.getByRole('button',{name:'縮小',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[data-testid="circuit-pdf-ai-zoom"] output').textContent==='200%');
    await zoom.getByRole('button',{name:'關閉放大檢視',exact:true}).click();
    await zoom.waitFor({state:'hidden'});
    assert.ok(await dialog.isVisible(),'closing the viewer keeps the comparison open');
    // Each finding shows its spot cut from both drawings, reference left and checked drawing right, on its own row
    // (owner 2026-12-02: 「直接擷取錯誤的圖，左右兩邊直接看更快，點下去還能跳過去」); pressing one opens both drawings large on it.
    const crops=dialog.locator('.circuit-pdf-ai-finding').first().locator('.circuit-finding-crop');
    assert.deepEqual((await crops.locator('.circuit-finding-crop-label').allInnerTexts()).map(text=>text.slice(0,3)),['基準版','比對版']);
    // Drawn once they have come into view.
    await crops.first().scrollIntoViewIfNeeded();
    await crops.nth(0).locator('img').waitFor();await crops.nth(1).locator('img').waitFor();
    assert.equal(await dialog.locator('.circuit-pdf-ai-finding').first().locator('.circuit-finding-crop-frame').count(),2,'the box of the finding is outlined on both pictures');
    await page.screenshot({path:path.join(evidence,`finding-crops-${width}.png`)});
    if(phone)await crops.nth(1).tap();else await crops.nth(1).click();
    await zoom.waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-testid="circuit-pdf-ai-zoom"] output')?.textContent==='300%');
    await zoom.getByRole('button',{name:'關閉放大檢視',exact:true}).click();
    await zoom.waitFor({state:'hidden'});
    assert.equal(await dialog.locator('.circuit-pdf-ai-finding').first().evaluate(node=>node.open),false,'pressing a picture opens the drawings, it does not unfold the finding');

    // 下載報告: every page, every difference, the marked drawings.
    await top();
    const [download]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'下載報告',exact:true}).click()]);
    const file=path.join(evidence,`report-${width}.xlsx`);
    await download.saveAs(file);
    assert.match(download.suggestedFilename(),/^工作版本 V2-比對報告-\d{8}\.xlsx$/);
    await dialog.locator('.circuit-pdf-ai-notice').waitFor();
    const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    // 2026-12-02: crops of only the place of each finding, review columns for the boss, every column and rule explained.
    assert.deepEqual(book.worksheets.map(sheet=>sheet.name),['總覽','問題清單','各頁結果','參考（不是錯誤）','欄位說明','檢查規則']);
    const cells=(sheet,row)=>book.getWorksheet(sheet).getRow(row).values.slice(1).map(value=>String(value??''));
    const summary=Object.fromEntries(book.getWorksheet('總覽').getSheetValues().filter(Boolean).map(row=>[String(row[1]),String(row[2]??'')]));
    assert.equal(summary['已比對'],'6 頁（兩版相同 4、沒有差異 0、只有參考 0、有問題 2、有地方沒辦法確認 0）');assert.match(summary['比對失敗'],/^0 頁/);assert.match(summary['AI 用量'],/輸入 8,400、輸出 760/);
    assert.equal(book.getWorksheet('各頁結果').rowCount,7);
    assert.deepEqual(cells('各頁結果',2).slice(0,4),['1','1','兩版相同','不用處理']);
    const problems=book.getWorksheet('問題清單');
    assert.deepEqual(cells('問題清單',1).slice(14,21),['覆檢結論','覆檢後嚴重度','負責人','期限','覆檢說明','覆檢人','覆檢日期']);
    assert.deepEqual(cells('問題清單',2).slice(0,6),['必須檢查','N6 只有一版有的線名','2','2','F1','字改了：NET_2 → NET_2_NEW']);
    assert.equal(problems.getRow(2).getCell(15).dataValidation.type,'list','覆檢結論 is a choice');
    assert.equal(problems.getRow(2).getCell(16).dataValidation.type,'list','覆檢後嚴重度 is a choice');
    // Two crops a finding (the official drawing and the user's own), only of that place; no whole page.
    const images=problems.getImages();
    assert.equal(images.length,(problems.rowCount-1)*2,'both drawings of every finding');
    assert.ok(images.every(image=>image.range.ext.width===320&&image.range.ext.height===180));
    // Every item of 參考（不是錯誤） is cropped too (the model's additions here), or says that drawing has no box.
    const references=book.getWorksheet('參考（不是錯誤）');
    assert.ok(references.rowCount>1,'the model\'s additions are listed for reference');
    assert.deepEqual(cropGaps(problems,[11,12]),[]);assert.deepEqual(cropGaps(references,[9,10]),[]);
    assert.ok(references.getImages().length>0,'a reference item boxed on a drawing has its crop');
    assert.match(summary['截圖'],/^\d+ 張：問題清單 \d+ 項、參考 \d+ 項/);
    if(width===1440) await verifyEveryCrop(page,path.join(evidence,'every-crop.xlsx'));
    assert.ok(book.getWorksheet('欄位說明').rowCount>20);
    assert.ok(book.getWorksheet('檢查規則').getSheetValues().some(row=>row&&String(row[2]).startsWith('C2 腳位接法')));

    // A timeout and a dropped connection need no manual retry, and no page is marked failed on the way.
    await dialog.getByLabel('比對過的頁也重新比對').check();
    await qa(()=>{window.__circuitAiQA.calls=[];window.__circuitAiQA.networkDown=2;window.__circuitAiQA.failOnce=[5];});
    const statuses=[];
    const watch=setInterval(()=>{page.evaluate(()=>[...document.querySelectorAll('.circuit-pdf-ai-batch-pages button')].map(node=>node.dataset.status)).then(value=>statuses.push(...value)).catch(()=>{});},60);
    await all.click();
    await dialog.locator('.circuit-pdf-ai-wait[data-kind="network"]').waitFor();
    assert.match(await dialog.locator('.circuit-pdf-ai-wait').innerText(),/秒後自動再試.*沒有頁面被算成失敗/);
    await finished();clearInterval(watch);
    assert.ok(!statuses.includes('failed'),'nothing was shown as failed while waiting');
    assert.deepEqual(await qa(()=>window.__circuitAiQA.calls.map(call=>call.target.workingPage).sort()),[2,5,5]);
    assert.match(await progress.getByRole('status').innerText(),/已比對 6／6 頁/);

    // Without the AI step the comparison costs nothing and still lists every difference.
    await dialog.getByLabel('用 AI 複查差異與待核對頁').uncheck();
    await qa(()=>{window.__circuitAiQA.calls=[];});
    await all.click();await finished();
    assert.equal(await qa(()=>window.__circuitAiQA.calls.length),0);
    assert.deepEqual(await qa(()=>window.__circuitAiQA.saveRecords.slice(-6).map(row=>[row.workingPage,row.modelLabel,row.findings]).sort((a,b)=>a[0]-b[0])),[[1,'本機比對（未使用 AI）',0],[2,'本機比對（未使用 AI）',1],[3,'本機比對（未使用 AI）',0],[4,'本機比對（未使用 AI）',0],[5,'本機比對（未使用 AI）',1],[6,'本機比對（未使用 AI）',0]]);
    // 2026-11-23 「我在另一個電腦比對完成，為何換一個電腦看不到了」: a window opened afresh (another computer) lists what is stored
    // without pressing anything, and compares nothing again.
    const callsBefore=await qa(()=>window.__circuitAiQA.calls.length),savesBefore=await qa(()=>window.__circuitAiQA.saves);
    await dialog.getByRole('button',{name:'關閉 AI 比對',exact:true}).click();await dialog.waitFor({state:'detached'});
    await page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}).click();
    await progress.getByRole('status').filter({hasText:/已比對 6／6 頁 · 兩版相同 4 · 檢查 2 頁/}).waitFor();
    assert.equal(await dialog.getByText('還沒有比對結果',{exact:true}).count(),0);
    assert.equal(await qa(()=>window.__circuitAiQA.calls.length),callsBefore,'opening the window sends nothing to the AI');
    assert.equal(await qa(()=>window.__circuitAiQA.saves),savesBefore,'and stores nothing');
    assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    assert.deepEqual(errors,[]);
    return {width,checks:['identical sheets settled without AI','no page compared or stored twice','renamed net is one located difference','zoom viewer follows a chosen difference','report holds summary, pages, differences and drawings','timeout and dropped connection recover by themselves','comparison without AI costs nothing']};
  } finally { await context.close(); }
}

// 2026-11-24 (the user's MCU1 sheet, 「你自己看，幫我解決」): one block of an otherwise unchanged sheet drawn again elsewhere
// put 40 marks on top of each other. It is one finding now, its parts and nets compared by name, and no two number tags
// on a drawing cover each other.
async function tagsApart(scope) {
  return scope.evaluate(root => {
    const clashes = [];
    for (const surface of root.querySelectorAll('.circuit-pdf-ai-annotation-surface, .circuit-pdf-ai-zoom-sheet')) {
      const tags = [...surface.querySelectorAll('.circuit-pdf-ai-annotation-box > span')].map(node => ({ id: node.textContent, box: node.getBoundingClientRect() })).filter(tag => tag.box.width);
      for (let i = 0; i < tags.length; i++) for (let j = i + 1; j < tags.length; j++) {
        const a = tags[i].box, b = tags[j].box;
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) clashes.push(`${tags[i].id}/${tags[j].id}`);
      }
    }
    return clashes;
  });
}
async function runMovedBlock(browser,origin,width) {
  const phone=width<768;
  const context=await browser.newContext({viewport:{width,height:884},isMobile:phone,hasTouch:phone,reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(30000);
    await page.goto(origin+'/?movedBlock');
    await page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}).click();
    const dialog=page.getByTestId('circuit-pdf-ai-review');
    await dialog.getByRole('combobox',{name:'AI 初審服務',exact:true}).selectOption('qa-vision');
    await dialog.getByLabel('用 AI 複查差異與待核對頁').uncheck();
    const progress=dialog.getByRole('region',{name:'全部頁面比對進度'});
    const chip=number=>progress.getByRole('button',{name:chipName(number)});
    const press=async locator=>{if(phone)await locator.tap();else await locator.click();};
    await dialog.getByRole('button',{name:'全部頁面比對',exact:true}).click();
    await progress.getByText('全部頁面比對已結束',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__circuitAiQA.calls.length),0);
    assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.saveRecords.map(row=>[row.workingPage,row.source]).sort()),[[1,'local'],[2,'local'],[3,'local']]);
    assert.deepEqual([await chip(1).getAttribute('data-outcome'),await chip(2).getAttribute('data-outcome'),await chip(3).getAttribute('data-outcome')],['common','different','common'],'a new company in the title block is not a difference');
    assert.equal((await chip(1).locator('strong').innerText()).trim(),'沒有差異，只有參考 1 項');
    await press(chip(2));
    await dialog.getByRole('heading',resultHeading(2,2)).waitFor();
    const titles=(await dialog.locator('.circuit-pdf-ai-finding summary').allInnerTexts()).map(text=>text.trim());
    assert.equal(titles.length,2,titles.join(' | '));
    assert.ok(titles.some(title=>/^參考（不是錯誤）[\s\S]*R1 不算錯的地方[\s\S]*標題欄不一樣（公司、作者、日期等 1 處）/.test(title)),titles.join(' | '));
    // 2026-12-02: a part-like word rewritten in place is filed under 位號 (C1); with no part pins read on it (it could be a pin
    // name) it is 必須檢查 — 必須馬上修正 needs both drawings to read it as a part's (位號改了).
    assert.ok(titles.some(title=>/^必須檢查[\s\S]*C1 位號（location）[\s\S]*字改了：R910 → R920/.test(title)),titles.join(' | '));
    // Owner 2026-12-02 (「如果他只是位置不一樣，不用顯示就當作他是過關，還有如果他只是線條不太一樣，你也不用再報」): the block's 16
    // words that only moved and the lines that moved with them are not listed at all.
    assert.ok(!titles.some(title=>/搬走或重畫|搬到別的位置|換了位置|位置不同|段字的位置不一樣/.test(title)),titles.join(' | '));
    // The summary counts only the rename and says what is listed apart.
    assert.match(await dialog.locator('.circuit-pdf-ai-results > header .circuit-pdf-ai-result-summary').innerText(),/這一頁有 1 個地方不一樣（字改了 1 個）。另外 1 項只是參考或不算錯/);
    await dialog.locator('.circuit-pdf-ai-annotation-box').first().waitFor();
    assert.deepEqual(await tagsApart(dialog),[]);
    await page.screenshot({path:path.join(evidence,`moved-block-${width}.png`)});
    await press(dialog.getByRole('button',{name:'放大檢視兩版',exact:true}));
    const zoom=page.locator('.circuit-pdf-ai-zoom');
    await zoom.locator('.circuit-pdf-ai-annotation-box').first().waitFor();
    assert.deepEqual(await tagsApart(zoom),[]);
    await page.screenshot({path:path.join(evidence,`moved-block-zoom-${width}.png`)});
    await page.keyboard.press('Escape');
    assert.deepEqual(errors,[]);
    return {width,checks:['a moved block is compared by content: its moved words and the lines moved with them are not listed','a rename beside it stays its own finding','no two tags cover each other']};
  } finally { await context.close(); }
}

// Real redrawn PDFs, local-only first. Page 1 has the same words and a visible gap in a line.
async function runRedrawn(browser,origin,width) {
  const phone=width<768;
  const context=await browser.newContext({viewport:{width,height:884},isMobile:phone,hasTouch:phone,reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(30000);
    await page.goto(origin+'/?redrawn');
    await page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}).click();
    const dialog=page.getByTestId('circuit-pdf-ai-review');
    await dialog.getByRole('combobox',{name:'AI 初審服務',exact:true}).selectOption('qa-vision');
    const useAi=dialog.getByLabel('用 AI 複查差異與待核對頁');
    await useAi.uncheck();
    const progress=dialog.getByRole('region',{name:'全部頁面比對進度'});
    const chip=number=>progress.getByRole('button',{name:chipName(number)});
    const press=async locator=>{if(phone)await locator.tap();else await locator.click();};
    await dialog.getByRole('button',{name:'全部頁面比對',exact:true}).click();
    await progress.getByText('全部頁面比對已結束',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__circuitAiQA.calls.length),0,'local-only sends no pages to the provider');
    assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.saveRecords.map(row=>[row.workingPage,row.source]).sort()),[[1,'local'],[2,'local'],[3,'local'],[4,'local'],[5,'local']]);
    // Method 21: a sheet drawn again is compared by its content (parts, line names, values); these drawings have no part
    // pins to read, so each page says its wiring was not compared rather than 圖形無法疊合.
    const outcomes={};
    for(const number of [1,2,3,4,5]) outcomes[number]=[await chip(number).getAttribute('data-outcome'),(await chip(number).innerText()).replace(/\s+/g,' ')];
    for(const number of [2,3,4]) {
      assert.equal(outcomes[number][0],'different',JSON.stringify(outcomes));
      assert.match(outcomes[number][1],/(必修|檢查|判斷) \d+.*（接線沒比到）/,JSON.stringify(outcomes));
    }
    for(const number of [1,5]) {
      assert.equal(outcomes[number][0],'unverified',JSON.stringify(outcomes));
      assert.match(outcomes[number][1],/內容沒有差異.*接線沒比到/,JSON.stringify(outcomes));
    }
    assert.match(await progress.getByRole('status').innerText(),/有地方沒辦法確認 2/);
    await page.screenshot({path:path.join(evidence,`redrawn-${width}.png`)});
    // 下載判讀資料: everything the comparison read on the page on screen, as one file for whoever traces a miss.
    const diagnose=dialog.getByTestId('circuit-pdf-diagnostics');
    assert.match(await diagnose.getAttribute('title'),/漏框.*交給查問題的人/);
    const [download]=await Promise.all([page.waitForEvent('download'),press(diagnose)]);
    assert.match(download.suggestedFilename(),/^判讀資料-基準第\d+頁-比對第\d+頁\.json$/);
    const diagnostics=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
    assert.equal(diagnostics.kind,'circuit-page-diagnostics');
    assert.ok(diagnostics.texts.base.length>0&&diagnostics.texts.work.length>0,'every word of both pages with its place');
    assert.ok(Array.isArray(diagnostics.summary.findings)&&diagnostics.diff&&typeof diagnostics.method==='number');
    await dialog.getByText(/已下載「判讀資料-/).waitFor();
    await page.screenshot({path:path.join(evidence,`diagnostics-${width}.png`)});

    await press(chip(2));
    await dialog.getByRole('heading',resultHeading(2,2)).waitFor();
    const summary=await dialog.locator('.circuit-pdf-ai-results > header .circuit-pdf-ai-result-summary').innerText();
    assert.match(summary,/重畫的圖/);assert.match(summary,/整頁重畫，線條的位置不比/);assert.match(summary,/讀不到零件腳位，接線沒有比到/);
    assert.match(await dialog.locator('.circuit-pdf-ai-finding summary').first().innerText(),/F1 · 本頁只在基準版讀到的零件編號：R204/);
    assert.equal(await dialog.locator('.circuit-pdf-ai-finding summary').filter({hasText:'零件編號：R204'}).count(),1);
    assert.equal(await dialog.locator('.circuit-pdf-ai-finding summary').filter({hasText:/圖形位置或畫法不同|線或符號/}).count(),0,'the lines of a redrawn sheet, all somewhere else by nature, are not listed');
    await page.screenshot({path:path.join(evidence,`redrawn-page2-${width}.png`)});
    await press(chip(3));
    await dialog.getByRole('heading',resultHeading(3,3)).waitFor();
    assert.match(await dialog.locator('.circuit-pdf-ai-finding summary').first().innerText(),/這一頁只有基準版有 U30，比對版第 4 頁才有同名標示/);
    await press(chip(1));
    await dialog.getByRole('heading',resultHeading(1,1)).waitFor();
    await useAi.check();
    await page.evaluate(()=>window.__circuitAiQA.mode='redraw-gap');
    await press(dialog.getByRole('button',{name:'重新比對這一頁',exact:true}));
    const row=dialog.locator('.circuit-pdf-ai-finding').filter({hasText:'下方水平線中央有空隙'});
    await row.locator('summary').waitFor();
    const request=await page.evaluate(()=>window.__circuitAiQA.calls.at(-1));
    assert.equal(request.target.workingPage,1);
    assert.ok(request.images>=2);
    assert.match(request.text,/無法可靠疊合兩版圖形/);
    assert.equal(await page.evaluate(()=>window.__circuitAiQA.rows.at(-1).source),'ai');
    assert.equal(await dialog.locator('.circuit-pdf-ai-checks > div').first().getAttribute('data-state'),'possible-issue');
    const region=dialog.getByRole('region',{name:'AI 圖面標註',exact:true});
    for(const side of ['基準版','比對版']) {
      const marker=region.getByRole('button',{name:new RegExp(`^${side} F\\d+：下方水平線中央有空隙$`)});
      await marker.waitFor();
      // A wiring lead only the model saw (the drawings cannot be overlaid): 需要判斷 at most (線路比對檢查規範 A1).
      assert.equal(await marker.getAttribute('data-severity'),'judge');
    }
    const workMarker=region.getByRole('button',{name:/^比對版 F\d+：下方水平線中央有空隙$/});
    await workMarker.scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(evidence,`redrawn-wire-${width}.png`)});
    await press(workMarker.locator('span').first());
    assert.equal(await row.getAttribute('open'),'');
    // Even with no local differences to list, unregistered graphics need the selected AI review.
    await press(chip(5));
    await dialog.getByRole('heading',resultHeading(5,5)).waitFor();
    await page.evaluate(()=>window.__circuitAiQA.mode='redraw-unclear');
    await press(dialog.getByRole('button',{name:'重新比對這一頁',exact:true}));
    await page.waitForFunction(()=>window.__circuitAiQA.rows.at(-1)?.source==='ai'&&window.__circuitAiQA.rows.at(-1)?.workingPage===5);
    assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.calls.map(call=>call.target.workingPage)),[1,5]);
    assert.equal(await dialog.locator('.circuit-pdf-ai-checks > div').first().getAttribute('data-state'),'unverifiable');
    assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    assert.deepEqual(errors,[]);
    return {width,checks:['local-only redraw remains unverified','unmatched reference located','same-name cross-sheet candidate flagged for review','AI opted in on a real wire gap in a redrawn PDF; simulated provider finding saved and opens on both annotated drawings']};
  } finally { await context.close(); }
}

async function runTerminalLabels(browser,origin,width) {
  const context=await browser.newContext({viewport:{width,height:884},isMobile:width<768,hasTouch:width<768,reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
    const page=await context.newPage();
    await page.goto(origin+'/?terminalLabels');
    await page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}).click();
    const dialog=page.getByTestId('circuit-pdf-ai-review');
    await dialog.getByLabel('用 AI 複查差異與待核對頁').uncheck();
    await dialog.getByRole('button',{name:'只比對這一頁',exact:true}).click();
    await page.waitForFunction(()=>window.__circuitAiQA.rows.length===1);
    const [report]=await page.evaluate(()=>window.__circuitAiQA.rows);
    assert.equal(report.source,'local');
    const actionable=report.findings.filter(item=>!item.title.startsWith('參考：')&&!item.title.startsWith('不算錯：'));
    for(const title of ['同一位置的標示互換：13 → 14','同一位置的標示互換：14 → 13']) {
      const item=actionable.find(item=>item.title===title);
      assert.ok(item?.officialBox&&item?.workingBox,JSON.stringify(actionable.map(item=>item.title)));
      assert.equal(item.certainty,'unclear');
    }
    // Owner 2026-12-02 (「如果他只是位置不一樣，不用顯示就當作他是過關」): the pin number 101 that only moved is the same words,
    // not compared by place and not listed anywhere.
    assert.ok(!report.findings.some(item=>/101|位置不同/.test(item.title)),JSON.stringify(report.findings.map(item=>item.title)));
    assert.ok(actionable.some(item=>item.officialEvidence.includes('K12')&&item.workingEvidence.includes('K1')),JSON.stringify(actionable.map(item=>item.title)));
    const marker=dialog.getByRole('button',{name:/^比對版 F\d+：同一位置的標示互換：13 → 14$/});
    await marker.scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(evidence,`terminal-swap-${width}.png`)});
    await marker.locator('span').first().click();
    await dialog.locator('.circuit-pdf-ai-finding[open]').filter({hasText:'同一位置的標示互換：13 → 14'}).waitFor();
    return {width,checks:['real PDF.js separate K1 plus terminal 2 stays distinct from K12','13/14 exchange flagged and boxed; 101 that only moved is not listed','tapping the swapped terminal opens the correct finding']};
  } finally { await context.close(); }
}

// The crop cells of a sheet that hold neither a picture anchored in them nor the words saying that drawing has no box.
function cropGaps(sheet, columns) {
  const anchored = new Set(sheet.getImages().map(image => `${image.range.tl.nativeRow + 1}:${image.range.tl.nativeCol + 1}`));
  const gaps = [];
  sheet.eachRow((row, number) => { if (number > 1) for (const column of columns) if (!anchored.has(`${number}:${column}`) && row.getCell(column).value !== '（這一版沒有可以框的位置）') gaps.push(`${number}:${column} ${row.getCell(column).value}`); });
  return gaps;
}

// 2026-12-02 (「截圖最多300項我覺得不行必須全部因為N V要看全部」): every item is cropped, past the old 300, and the renamed
// nets that land in 參考（不是錯誤） too. Real PDF.js documents of three pages (official page 3 against page 2 of the redraw,
// so a crop from the wrong page shows), 200 N6 + 130 V1 findings and 40 N1 references, all boxed.
async function verifyEveryCrop(page, file) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(async () => {
    const { exportCircuitPdfAiReport } = await import('/src/components/circuit-changes/circuitPdfAiReportExport.ts');
    const qa = window.__circuitAiQA, report = structuredClone(qa.rows[0]), base = { ...report.findings[0], decision: 'pending' };
    const drawn = { official: [], working: [] };
    const watched = async (label, side) => { const pdf = await qa.make.pdf(label, 3), getPage = pdf.getPage.bind(pdf); pdf.getPage = number => { drawn[side].push(number); return getPage(number); }; return pdf; };
    const official = await watched('OFFICIAL_SHEET', 'official'), working = await watched('WORKING_SHEET', 'working');
    report.workingPage = 2; report.officialPage = 3;
    delete base.certainty; delete base.reviewNote; delete base.reviewedBy; delete base.reviewedAt;
    const box = i => ({ x: .02 + (i % 24) * .04, y: .04 + (Math.floor(i / 24) % 20) * .045, width: .03, height: .02 });
    const item = (i, title, category) => ({ ...base, id: `F${i + 1}`, title, category, officialBox: box(i), workingBox: box(i) });
    const all = [
      ...Array.from({ length: 200 }, (_, i) => item(i, `字改了：NET_${i} → NET_${i}_NEW`, 'net-name')),
      ...Array.from({ length: 130 }, (_, i) => item(200 + i, `R${300 + i} 的數值不一樣：10K → 4.7K`, 'label-name')),
      ...Array.from({ length: 40 }, (_, i) => item(330 + i, `線名和基準版不一樣、但接到同樣腳位的線 NET_${i} → NET_${i}_B`, 'net-name')),
    ];
    report.findings = all.slice(0, 40); report.additionalLocalFindings = all.slice(40); report.local.omitted = all.length - 40;
    const stages = [];
    const result = await exportCircuitPdfAiReport({ official: { name: 'official.pdf', pdf: official }, working: { name: 'working.pdf', pdf: working },
      pages: [{ workingPage: 2, officialPage: 3, report }], userName: 'QA', onProgress: (_done, _total, stage) => stages.push(stage) });
    qa.everyCrop = { result, stages: [...new Set(stages)], drawn };
  })]);
  await download.saveAs(file);
  const { result, stages, drawn } = await page.evaluate(() => window.__circuitAiQA.everyCrop);
  assert.match(result.fileName, /^working-比對報告-\d{8}\.xlsx$/);
  assert.deepEqual({ ...result, fileName: undefined }, { fileName: undefined, findings: 330, references: 40, crops: 740, unavailable: 0 });
  assert.deepEqual(stages, ['crops', 'file'], 'the button says when the file itself is being written');
  assert.deepEqual(drawn, { official: [3], working: [2] }, 'each crop from its own drawing and page, each page drawn once');
  // ExcelJS never settles a write whose zip step fails; the report ends the wait with a plain error instead.
  const failed = await page.evaluate(async () => {
    const { writeCircuitReportWorkbook } = await import('/src/components/circuit-changes/circuitPdfAiReportExport.ts');
    const { default: ExcelJS } = await window.__circuitAiQA.make.excel(), book = new ExcelJS.Workbook();
    book.addWorksheet('QA').addRow(['QA']);
    const timeout = new Promise(resolve => setTimeout(() => resolve('still waiting after 10 s'), 10000));
    return Promise.race([writeCircuitReportWorkbook(book, { zip: { compression: 'FORCED_FAILURE' } }).then(() => 'written', error => error.message), timeout]);
  });
  assert.match(failed, /^報告沒有寫成 Excel 檔（.*）。截圖很多時可能是這台電腦的記憶體不夠/);
  const ExcelJS = require('exceljs'), book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const problems = book.getWorksheet('問題清單'), references = book.getWorksheet('參考（不是錯誤）');
  assert.equal(problems.rowCount - 1, 330); assert.equal(references.rowCount - 1, 40);
  assert.equal(problems.getImages().length, 660, 'both drawings of all 330 findings, past the old cap of 300');
  assert.equal(references.getImages().length, 80, 'and of the 40 renamed nets in 參考（不是錯誤）');
  assert.deepEqual(cropGaps(problems, [11, 12]), []); assert.deepEqual(cropGaps(references, [9, 10]), []);
  const rulesOf = (sheet, column) => { const counts = {}; sheet.eachRow((row, number) => { if (number > 1) counts[row.getCell(column).value] = (counts[row.getCell(column).value] ?? 0) + 1; }); return counts; };
  assert.deepEqual(rulesOf(problems, 2), { 'N6 只有一版有的線名': 200, 'V1 零件數值': 130 });
  assert.deepEqual(rulesOf(references, 4), { 'N1 線名改名': 40 });
  const summary = Object.fromEntries(book.getWorksheet('總覽').getSheetValues().filter(Boolean).map(row => [String(row[1]), String(row[2] ?? '')]));
  assert.match(summary['截圖'], /^740 張：問題清單 330 項、參考 40 項，每一項都截官方版與自己畫的那一塊/);
  assert.doesNotMatch(JSON.stringify(book.getWorksheet('總覽').getSheetValues()), /300|網站查看/);
}

async function verifyLiteralExcel(page, file) {
  const labels = ['=PLC+CAB1-K12', '+24V', '-X1:2', '1/2', '0V', '1E3'];
  const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(async labels => {
    const { exportCircuitPdfAiReport } = await import('/src/components/circuit-changes/circuitPdfAiReportExport.ts');
    const report = structuredClone(window.__circuitAiQA.rows[0]);
    report.findings = labels.map((label, i) => ({ ...report.findings[i], officialEvidence: label, workingEvidence: label, officialBox: null, workingBox: null }));
    delete report.additionalLocalFindings;
    report.local.omitted = 0;
    const source = { name: 'test.pdf', pdf: { numPages: 1 } };
    await exportCircuitPdfAiReport({ official: source, working: source, pages: [{ workingPage: 1, officialPage: 1, report }], userName: 'QA' });
  }, labels)]);
  await download.saveAs(file);
  const ExcelJS = require('exceljs'), workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  // The evidence columns of 問題清單 (官方版本畫的, 自己畫的) or of 參考（不是錯誤）, wherever the finding's level put it.
  const places = [[workbook.getWorksheet('問題清單'), 8, 9], [workbook.getWorksheet('參考（不是錯誤）'), 6, 7]];
  for (const label of labels) {
    const found = places.flatMap(([sheet, official, working]) => { const rows = []; sheet.eachRow((row, number) => { if (number > 1 && row.getCell(official).value === label) rows.push([row, official, working]); }); return rows; });
    assert.equal(found.length, 1, label);
    for (const [row, official, working] of found) for (const column of [official, working]) {
      const cell = row.getCell(column);
      assert.equal(cell.type, ExcelJS.ValueType.String);
      assert.equal(cell.value, label);
      assert.equal(cell.formula, undefined);
    }
  }
}

async function runOverflowCandidates(browser,origin,width) {
  const phone=width<768;
  const context=await browser.newContext({viewport:{width,height:884},isMobile:phone,hasTouch:phone,reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
    const page=await context.newPage();
    const press=locator=>phone?locator.tap():locator.click();
    const open=()=>press(page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}));
    await page.goto(origin+'/?denseLabels');await open();
    const dialog=page.getByTestId('circuit-pdf-ai-review');
    await dialog.getByLabel('用 AI 複查差異與待核對頁').uncheck();
    await press(dialog.getByRole('button',{name:'全部頁面比對',exact:true}));
    await dialog.getByRole('region',{name:'全部頁面比對進度'}).getByText('全部頁面比對已結束',{exact:true}).waitFor();
    const report=await page.evaluate(()=>window.__circuitAiQA.rows[0]);
    assert.equal(report.findings.length,40);
    assert.equal(report.additionalLocalFindings?.length,208,report.summary);
    const all=[...report.findings,...report.additionalLocalFindings];
    const nets=Array.from({length:248},(_,i)=>`CPU_${String(i+1).padStart(3,'0')}`);
    assert.deepEqual(all.map(f=>f.id),nets.map((_,i)=>`F${i+1}`));
    assert.deepEqual(all.map(f=>[f.officialEvidence,f.workingEvidence]).sort(),nets.map(net=>[`${net}_P`,`${net}_N`]));
    const last=report.additionalLocalFindings.at(-1);
    assert.equal(last.id,'F248');assert.ok(last.workingBox&&last.officialBox);
    const panel=dialog.locator('.circuit-pdf-candidates');
    await press(panel.locator(':scope > summary'));
    const ranges=panel.getByRole('combobox',{name:'選擇候選編號範圍'});
    const next=panel.getByRole('button',{name:'下一頁'}),previous=panel.getByRole('button',{name:'上一頁'});
    assert.equal(await previous.isDisabled(),true);
    await press(next);assert.equal(await ranges.inputValue(),'1');
    await press(previous);assert.equal(await ranges.inputValue(),'0');
    await ranges.selectOption({label:'F241–F248'});
    const row=panel.getByRole('listitem').filter({has:page.getByRole('button',{name:'在原圖定位 F248',exact:true})});
    await press(row.locator('summary'));assert.ok((await row.innerText()).includes(last.officialEvidence));assert.ok((await row.innerText()).includes(last.workingEvidence));
    assert.equal(await next.isDisabled(),true);assert.equal(await dialog.getByRole('group',{name:'F248 判定'}).count(),0);
    await page.screenshot({path:path.join(evidence,`candidates-${width}.png`)});
    const zoom=page.getByTestId('circuit-pdf-ai-zoom');
    const checkLocated=async side=>{
      const marker=zoom.getByRole('button',{name:`放大圖 ${side} F248：${last.title}`,exact:true});
      await marker.waitFor();
      await page.waitForFunction(node=>{
        const a=node.getBoundingClientRect(),b=node.closest('.circuit-pdf-ai-zoom-scroll').getBoundingClientRect();
        return a.x+a.width/2>=b.left && a.x+a.width/2<=b.right && a.y+a.height/2>=b.top && a.y+a.height/2<=b.bottom;
      },await marker.elementHandle());
      assert.equal(await marker.getAttribute('aria-pressed'),'true');
    };
    await press(row.getByRole('button',{name:'在原圖定位 F248'}));
    await checkLocated('比對版');assert.equal(await zoom.getByRole('button',{name:'判讀這一項'}).count(),0);
    if(phone)await press(zoom.getByRole('button',{name:'基準版',exact:true}));
    await checkLocated('基準版');
    await page.screenshot({path:path.join(evidence,`candidate-location-${width}.png`)});
    await press(zoom.getByRole('button',{name:'關閉放大檢視'}));
    assert.equal(await ranges.inputValue(),'20');
    const [download]=await Promise.all([page.waitForEvent('download'),press(dialog.getByRole('button',{name:'下載報告',exact:true}))]);
    const file=path.join(evidence,`candidates-${width}.xlsx`);await download.saveAs(file);
    const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook();await book.xlsx.readFile(file);
    const ids=[...book.getWorksheet('問題清單').getSheetValues().filter(Boolean).map(cells=>cells[5]),...book.getWorksheet('參考（不是錯誤）').getSheetValues().filter(Boolean).map(cells=>cells[3])].filter(id=>/^F\d+$/.test(String(id)));
    const exported=book.getWorksheet('問題清單').getSheetValues().filter(Boolean).find(cells=>cells[5]==='F248');
    assert.equal(new Set(ids).size,248,'all 248 findings, in 問題清單 or 參考（不是錯誤）');assert.equal(ids.length,248);assert.equal(exported[13],'還沒判定（這一項在摘要以外，網站上只能查看）');
    const coords=box=>[box.x,box.y,box.width,box.height].map(number=>Number((number*100).toFixed(4))).join(', ');
    assert.equal(exported[23],`官方版：${coords(last.officialBox)}\n自己畫的：${coords(last.workingBox)}`);
    if (!phone) await verifyLiteralExcel(page, path.join(evidence,'engineering-labels.xlsx'));
    await page.goto(origin+'/?denseLabels&focus=F248');await open();
    await checkLocated(phone?'比對版':'基準版');
    await press(zoom.getByRole('button',{name:'關閉放大檢視'}));
    assert.equal(await ranges.inputValue(),'20');assert.equal(await row.locator('details').getAttribute('open'),'');
    // Reopen a saved candidate with its evidence on opposite edges. Each pane must center its own box.
    const setWorkingBox=async side=>page.evaluate(side=>{
      const key='circuit-pdf-history-regression',saved=JSON.parse(localStorage.getItem(key));
      saved[0].additionalLocalFindings.at(-1).workingBox=side==='opposite'?saved[0].findings[0].workingBox:null;
      localStorage.setItem(key,JSON.stringify(saved));
    },side);
    await setWorkingBox('opposite');await page.reload();await open();await checkLocated('比對版');
    if(phone)await press(zoom.getByRole('button',{name:'基準版',exact:true}));
    await checkLocated('基準版');
    await setWorkingBox('absent');await page.reload();await open();await checkLocated('基準版');
    assert.equal(await zoom.getByRole('button',{name:`放大圖 比對版 F248：${last.title}`,exact:true}).count(),0);
    return {width,checks:['248 independent PDF net renames saved, last 208 retained','candidate pagination, evidence, read-only zoom and direct F248 link after reopening','both-side independent centers and one-sided original','F248 workbook row contains original coordinates for both PDFs']};
  } finally {await context.close();}
}

async function runLegacyHistory(browser,origin) {
  const context=await browser.newContext({viewport:{width:1440,height:884},reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
    const page=await context.newPage();
    const dialog=page.getByTestId('circuit-pdf-ai-review');
    const open=async()=>{await page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}).click();await dialog.waitFor();};
    const storageKey='circuit-pdf-history-regression';
    const oldId='00000000-0000-4000-8000-000000000008', note='舊版人工核對：請保留這筆獨立判讀。';
    await page.goto(origin+'/?legacyHistory');
    // A v8 record with the original wire label and the v8 metadata shape, before graphics/full-paint coverage existed.
    await page.evaluate(({storageKey,oldId})=>{
      const date='2026-11-25T03:00:00.000Z';
      const legacy={version:1,id:oldId,key:'v1:official-v1:work-v2:1:1',officialVersionId:'official-v1',workingVersionId:'work-v2',
        officialPage:1,workingPage:1,officialName:'官方基準 V1.pdf',workingName:'工作版本 V2.pdf',createdAt:date,updatedAt:date,
        generatedBy:'QA',modelLabel:'本機比對（未使用 AI）',source:'local',summary:'這一頁有 1 處差異。',
        local:{method:8,identical:false,changed:1,removed:0,added:0,moved:0,graphic:0,omitted:0,common:0},
        checks:['connectivity','net-name','label-name'].map(category=>({category,state:category==='net-name'?'possible-issue':'unverifiable',note:'舊版逐頁檢查'})),
        findings:[{id:'F1',category:'net-name',priority:'high',certainty:'suspected',title:'字改了：PCIE_RX_P → PCIE_RX_N',
          location:'左側',officialEvidence:'PCIE_RX_P',workingEvidence:'PCIE_RX_N',suggestion:'請在圖面核對。',
          officialBox:{x:.12,y:.28,width:.15,height:.058},workingBox:{x:.12,y:.28,width:.15,height:.058},
          decision:'pending',reviewNote:'',reviewedAt:'',reviewedBy:''}]};
      localStorage.setItem(storageKey,JSON.stringify([legacy]));
    },{storageKey,oldId});
    await page.reload();await open();
    await dialog.locator('.circuit-pdf-ai-finding summary > b').first().click();
    const decision=dialog.getByRole('group',{name:'F1 判定'}).getByRole('button',{name:'有問題',exact:true});
    const noteField=dialog.getByRole('textbox',{name:'F1 判定備註',exact:true});
    await decision.click();await noteField.fill(note);
    await dialog.getByRole('button',{name:'儲存判定',exact:true}).click();
    await page.waitForFunction(({storageKey,note})=>JSON.parse(localStorage.getItem(storageKey))[0].findings[0].reviewNote===note,{storageKey,note});
    const judged=await page.evaluate(key=>JSON.parse(localStorage.getItem(key))[0],storageKey);
    assert.equal(judged.id,oldId);assert.equal(judged.local.method,8);assert.equal(judged.findings[0].decision,'confirmed');
    // Reload to destroy React state. Default batch policy must read the stored, judged old record and create a new run.
    await page.reload();await open();
    await dialog.getByRole('combobox',{name:'AI 初審服務',exact:true}).selectOption('qa-vision');
    assert.ok(await dialog.getByLabel('用 AI 複查差異與待核對頁').isChecked());
    assert.equal(await dialog.getByLabel('比對過的頁也重新比對').isChecked(),false);
    await dialog.getByRole('button',{name:'全部頁面比對',exact:true}).click();
    await dialog.getByRole('region',{name:'全部頁面比對進度'}).getByText('全部頁面比對已結束',{exact:true}).waitFor();
    const rows=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),storageKey);
    assert.equal(rows.length,2);assert.deepEqual(rows.find(row=>row.id===oldId),judged);
    const fresh=rows.find(row=>row.id!==oldId);
    assert.notEqual(fresh.id,oldId);assert.ok(fresh.local.method>8);assert.equal(fresh.source,'local');assert.equal(fresh.key,judged.key);
    assert.ok(fresh.findings.some(item=>item.officialEvidence.includes('PCIE_RX_P')));
    assert.ok(fresh.findings.every(item=>item.decision==='pending'&&item.reviewNote===''&&item.reviewedBy===''&&item.reviewedAt===''));
    assert.equal(await page.evaluate(()=>window.__circuitAiQA.calls.length),0);
    await page.reload();await open();
    const history=dialog.getByRole('combobox',{name:'歷次 AI 初審',exact:true});
    await history.selectOption(oldId);
    await dialog.locator('.circuit-pdf-ai-finding summary > b').first().click();
    assert.equal(await decision.getAttribute('aria-pressed'),'true');assert.equal(await decision.isDisabled(),true);
    assert.equal(await noteField.inputValue(),note);
    return ['stored judged v8 report retained byte-for-byte after reload','default batch refreshed v8 with a new id locally without a provider call','fresh findings pending and blank','original confirmed decision and note accessible read-only after another reload'];
  } finally {await context.close();}
}

async function runLocalAssemblyFailure(browser, origin) {
  const context=await browser.newContext({viewport:{width:1440,height:884},reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
    const page=await context.newPage();
    await page.goto(origin+'/?sameSheets');
    await page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}).click();
    const dialog=page.getByTestId('circuit-pdf-ai-review');
    await dialog.getByLabel('用 AI 複查差異與待核對頁').uncheck();
    // Inject one structurally invalid ID *before* the real storable() validator. No save/network failure is involved.
    await page.evaluate(()=>{
      const original=crypto.randomUUID.bind(crypto), pixels=CanvasRenderingContext2D.prototype.getImageData;
      const stats=window.__assemblyQA={built:0,reads:0};
      crypto.randomUUID=()=>new Error().stack?.includes('buildCircuitLocalReport') && ++stats.built===3 ? 'invalid-report-id' : original();
      CanvasRenderingContext2D.prototype.getImageData=function(...args) {
        if(new Error().stack?.includes('renderPixels'))stats.reads++;
        return pixels.apply(this,args);
      };
    });
    await dialog.getByRole('button',{name:'全部頁面比對',exact:true}).click();
    const progress=dialog.getByRole('region',{name:'全部頁面比對進度'});
    const chip=number=>progress.getByRole('button',{name:chipName(number)});
    await progress.getByRole('button',{name:'繼續未完成頁面',exact:true}).waitFor({timeout:12000});
    assert.equal(await chip(3).getAttribute('data-status'),'failed');
    await chip(3).click();
    // 2026-12-02: the failure in plain words (what happened, whether to act, the steps), with the system's message kept.
    const failure=await progress.getByRole('alert').innerText();
    assert.match(failure,/比對版第 3 頁：這一頁的比對結果整理失敗/u);
    assert.match(failure,/要不要處理\s*馬上處理/u);
    assert.match(failure,/系統訊息：[\s\S]*比對版第 3 頁的結果少了該有的內容，所以沒有存進系統/u);
    const before=await page.evaluate(()=>({stats:{...window.__assemblyQA},rows:window.__circuitAiQA.saveRecords.map(r=>[r.workingPage,r.id])}));
    assert.deepEqual(before.rows.map(row=>row[0]).sort(),[1,2,4,5,6]);
    assert.equal(before.stats.built,6);
    assert.ok(before.stats.reads>0);
    assert.match(await progress.getByRole('status').innerText(),/已比對 5／6 頁.*失敗 1/);
    await progress.getByRole('button',{name:'繼續未完成頁面',exact:true}).click();
    await progress.getByText('全部頁面比對已結束',{exact:true}).waitFor();
    const after=await page.evaluate(()=>({stats:{...window.__assemblyQA},rows:window.__circuitAiQA.saveRecords.map(r=>[r.workingPage,r.id]),calls:window.__circuitAiQA.calls.length}));
    assert.equal(after.rows.length,6);assert.ok(after.rows[5][0]===3);assert.deepEqual(after.rows.slice(0,5),before.rows);
    assert.equal(after.stats.built,7);assert.equal(after.stats.reads,before.stats.reads,'retry builds only the failed report and reuses cached PDF evidence');
    assert.equal(after.calls,0);assert.match(await progress.getByRole('status').innerText(),/已比對 6／6 頁/);
    return ['invalid third report rejected by actual storage validator','five other pages saved once, failure and reason visible','retry reuses PDF evidence and stores only missing report'];
  } finally { await context.close(); }
}

async function runStopLoss(browser,origin) {
  const context=await browser.newContext({viewport:{width:1440,height:884},reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/?allPages');
    await page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true}).click();
    const dialog=page.getByTestId('circuit-pdf-ai-review');
    await dialog.getByRole('combobox',{name:'AI 初審服務',exact:true}).selectOption('qa-vision');
    await page.evaluate(()=>{window.__circuitAiQA.failPages=[1,2,3,4];});
    await dialog.getByRole('button',{name:'全部頁面比對',exact:true}).click();
    const progress=dialog.getByRole('region',{name:'全部頁面比對進度'});
    await progress.getByText('比對已自動停止',{exact:true}).waitFor();
    assert.match(await progress.locator('.circuit-pdf-ai-stop').innerText(),/已經連續 3 頁沒有比成功，所以先自動停下來，免得白白花掉 AI 的用量/);
    assert.ok(!(await page.evaluate(()=>window.__circuitAiQA.calls.map(call=>call.target.workingPage))).includes(4),'the page that had not started was not paid for');
    assert.equal(await progress.getByRole('button',{name:chipName(4)}).getAttribute('data-status'),'pending');
    assert.equal(await page.evaluate(()=>window.__circuitAiQA.saves),0);
    await page.screenshot({path:path.join(evidence,'stop-loss-1440.png')});
    // With the cause gone, 繼續 finishes what is left; the report can be made at any point.
    await page.evaluate(()=>{window.__circuitAiQA.failPages=[];});
    await progress.getByRole('button',{name:'繼續未完成頁面',exact:true}).click();
    await progress.getByText('全部頁面比對已結束',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__circuitAiQA.saves),4);
    assert.deepEqual(errors,[]);
    return {checks:['three failures in a row stop the batch','pages not started are not paid for','resume finishes the rest']};
  } finally { await context.close(); }
}

(async()=>{fs.mkdirSync(evidence,{recursive:true});const{createServer}=await import('vite');const mock=path.resolve('tests/support/circuitPdfAiReviewMock.ts');const server=await createServer({configFile:false,root:process.cwd(),cacheDir:path.join(evidence,'.vite'),resolve:{alias:[{find:'@/integrations/supabase/client',replacement:mock},{find:'../api-management/aiUsageTelemetry',replacement:mock},{find:'@',replacement:path.resolve('src')}]},optimizeDeps:{entries:['tests/support/circuitPdfAiReviewFixture.jsx'],include:['react/jsx-dev-runtime','pdfjs-dist','jspdf','exceljs']},worker:{format:'es'},server:{hmr:false,watch:null,host:'127.0.0.1',port:0,fs:{allow:[process.cwd(),evidence,fs.realpathSync('node_modules')]}},plugins:[{name:'circuit-ai-fixture',configureServer(vite){vite.middlewares.use((req,res,next)=>{if(req.url?.split('?')[0]!=='/')return next();res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><html lang="zh-Hant"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/tests/support/circuitPdfAiReviewFixture.jsx"></script></html>')})}}]});let browser;const results=[];
try{await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;browser=await chromium.launch({channel:'chrome'});
for(const width of[1440,1173,390]){const context=await browser.newContext({viewport:{width,height:884},hasTouch:true,isMobile:width<768,reducedMotion:'reduce'});await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());const page=await context.newPage(),errors=[];page.on('pageerror',error=>{errors.push(error.message);console.error('Browser error:',error.message)});page.setDefaultTimeout(20000);await page.goto(origin);const open=page.getByRole('button',{name:'開啟本頁 AI 初審',exact:true});await open.click();const dialog=page.getByTestId('circuit-pdf-ai-review');await dialog.waitFor();await dialog.getByRole('combobox',{name:'AI 初審服務',exact:true}).selectOption('qa-vision');
await dialog.getByRole('button',{name:'只比對這一頁',exact:true}).click();await page.waitForFunction(()=>window.__circuitAiQA.rows.length===1);assert.equal((await page.evaluate(()=>window.__circuitAiQA.calls))[0].images,4,'both whole pages and the changed area of both versions');assert.deepEqual((await page.evaluate(()=>window.__circuitAiQA.calls))[0].detail,['high','high','high','high']);assert.match((await page.evaluate(()=>window.__circuitAiQA.calls))[0].text,/程式已比對可讀文字與可疊合圖形/);assert.match((await page.evaluate(()=>window.__circuitAiQA.calls))[0].text,/PCIE_RX_P/);assert.match(await dialog.innerText(),/嚴重度由程式依規則判定/);const first=await page.evaluate(()=>window.__circuitAiQA.rows[0].id);
await verifyAnnotations(dialog,page,width);const confirmed=dialog.getByRole('group',{name:'F2 判定',exact:true}).getByRole('button',{name:'有問題',exact:true});await confirmed.click();await dialog.getByRole('textbox',{name:'F2 判定備註',exact:true}).fill('QA 已核對原生 netlist，應更正 P/N。');await dialog.getByRole('button',{name:'返回圖面',exact:true}).click();assert.ok(await dialog.isVisible());assert.match(await dialog.getByRole('alert').innerText(),/這一頁的判定改了還沒儲存，現在關掉會不見/);await dialog.getByRole('button',{name:'儲存判定',exact:true}).click();await page.waitForFunction(()=>window.__circuitAiQA.saves===2);assert.equal(await page.evaluate(()=>window.__circuitAiQA.rows[0].id),first);assert.equal(await page.evaluate(()=>window.__circuitAiQA.rows[0].findings[1].decision),'confirmed');assert.deepEqual(await page.evaluate(()=>window.__circuitAiQA.rows[0].findings[1].workingBox),{x:.125,y:.283,width:.15,height:.058});assert.equal(await page.evaluate(()=>window.__circuitAiQA.rows[0].findings[0].title),'字改了：PCIE_RX_P → PCIE_RX_N');await dialog.getByRole('button',{name:'返回圖面',exact:true}).click();await dialog.waitFor({state:'hidden'});await open.click();assert.match(await dialog.innerText(),/有問題/);await findingMarker(dialog.getByRole('region',{name:'AI 圖面標註',exact:true}),'基準版').waitFor();
await dialog.getByRole('button',{name:'重新比對這一頁',exact:true}).click();await page.waitForFunction(()=>window.__circuitAiQA.rows.length===2);assert.notEqual(await page.evaluate(()=>window.__circuitAiQA.rows.at(-1).id),first);await dialog.getByRole('combobox',{name:'歷次 AI 初審',exact:true}).selectOption(first);assert.match(await dialog.innerText(),/正在查看歷次比對/);if(!await confirmed.isVisible())await dialog.locator('.circuit-pdf-ai-finding summary > b').nth(1).click();assert.equal(await confirmed.isEnabled(),false);await dialog.getByRole('combobox',{name:'歷次 AI 初審',exact:true}).selectOption('');
if(width===1440){const saved=await page.evaluate(()=>window.__circuitAiQA.rows.at(-1).id);await page.evaluate(()=>window.__circuitAiQA.mode='invalid');await dialog.getByRole('button',{name:'重新比對這一頁',exact:true}).click();await dialog.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.__circuitAiQA.rows.at(-1).id),saved);await page.evaluate(()=>{window.__circuitAiQA.mode='normal';window.__circuitAiQA.saveFail=true});await dialog.getByRole('button',{name:'重新比對這一頁',exact:true}).click();await dialog.getByRole('alert').filter({hasText:'QA 模擬儲存失敗'}).waitFor();assert.equal(await page.evaluate(()=>window.__circuitAiQA.rows.length),2);await page.evaluate(()=>window.__circuitAiQA.saveFail=false);await dialog.getByRole('button',{name:'儲存判定',exact:true}).click();await page.waitForFunction(()=>window.__circuitAiQA.rows.length===3);const count=await page.evaluate(()=>window.__circuitAiQA.calls.length);await page.evaluate(()=>window.__circuitAiQA.mode='slow');await dialog.getByRole('button',{name:'重新比對這一頁',exact:true}).click();await page.waitForFunction(count=>window.__circuitAiQA.calls.length>count,count);await dialog.getByRole('button',{name:'取消比對',exact:true}).click();await dialog.getByRole('button',{name:'重新比對這一頁',exact:true}).waitFor({state:'visible'});assert.equal(await page.evaluate(()=>window.__circuitAiQA.rows.length),3);}
await page.setViewportSize({width,height:500});
await page.waitForFunction(()=>{const box=document.querySelector('[data-testid="circuit-pdf-ai-review"]').getBoundingClientRect();return box.y>=-1&&box.bottom<=501}).catch(async error=>{await page.screenshot({path:path.join(evidence,`failure-short-${width}.png`)});console.error(await dialog.boundingBox());throw error});
await dialog.locator('.circuit-pdf-ai-body').evaluate(node=>node.scrollTop=node.scrollHeight);const box=await dialog.boundingBox(),footer=await dialog.locator('.circuit-pdf-ai-footer').boundingBox();assert.ok(box.y>=-1&&box.y+box.height<=501);assert.ok(footer.y>=0&&footer.y+footer.height<=501);assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1));await page.screenshot({path:path.join(evidence,`short-${width}.png`)});await page.setViewportSize({width,height:884});await dialog.locator('.circuit-pdf-ai-body').evaluate(node=>node.scrollTop=0);await page.screenshot({path:path.join(evidence,`review-${width}.png`)});await dialog.getByRole('button',{name:'關閉 AI 比對',exact:true}).click();await dialog.waitFor({state:'hidden'});await page.getByRole('button',{name:'切換檢視權限',exact:true}).click();await open.click();assert.equal(await dialog.getByRole('button',{name:'重新比對這一頁',exact:true}).isEnabled(),false);assert.deepEqual(errors,[]);results.push({width,result:'passed',checks:['real PDF images and coordinate text sent','manual review save/reopen','old AI runs read-only','cancellation and failure preserve reports','short viewport no clipping','read-only permissions respected']});await context.close();}
for(const result of results) result.checks.push('PDF markers open the matching finding and reopen after save','unknown coordinates show page-level flags and no precise marker');
const parallelBatch=[];
for(const width of [1440,390])parallelBatch.push(await runParallelBatch(browser,origin,width));
const selectedBatch=[];
for(const width of [1440,390])selectedBatch.push(await runSelectedBatch(browser,origin,width));
const localFirst=[];
for(const width of [1440,390])localFirst.push(await runLocalFirst(browser,origin,width));
const redrawn=[];
for(const width of [1440,390])redrawn.push(await runRedrawn(browser,origin,width));
const movedBlock=[];
for(const width of [1440,390])movedBlock.push(await runMovedBlock(browser,origin,width));
const stopLoss=await runStopLoss(browser,origin);
const terminal=[];
for(const width of [1440,390])terminal.push(await runTerminalLabels(browser,origin,width));
const legacyHistory=await runLegacyHistory(browser,origin);
const localAssembly=await runLocalAssemblyFailure(browser,origin);
const overflow=[];
for(const width of [1440,390])overflow.push(await runOverflowCandidates(browser,origin,width));
fs.writeFileSync(path.join(evidence,'browser-report.json'),JSON.stringify({result:'passed',checks:results,parallelBatch,selectedBatch,localFirst,redrawn,movedBlock,stopLoss,terminal,legacyHistory,localAssembly,overflow},null,2));console.log(JSON.stringify({checks:results,parallelBatch,selectedBatch,localFirst,redrawn,movedBlock,stopLoss,terminal,legacyHistory,localAssembly,overflow}));
}finally{if(browser)await browser.close();await server.close()}})().catch(error=>{console.error(error);process.exitCode=1});


