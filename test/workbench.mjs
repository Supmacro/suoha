import {chromium} from "playwright"
import assert from "node:assert/strict"
const browser=await chromium.launch({channel:"msedge"})
try{
const p=await browser.newPage({viewport:{width:1360,height:900}})
const errors=[]
p.on("pageerror",e=>errors.push(e.message))
p.setDefaultTimeout(8000)
await p.goto((process.env.BASE||"http://127.0.0.1:8789")+"/research/")
const click=name=>p.getByRole('button',{name,exact:true}).first().click()
await p.locator('.indices').waitFor()
await click('龙头梯队')
await p.locator(".compare tbody tr").first().click()
await p.getByText("策略匹配",{exact:true}).waitFor()
const strategy=p.locator("details").first()
await strategy.locator('summary').click()
const label=await strategy.locator('summary').innerText()
await strategy.getByText("回测此策略").click()
const chosen=await p.locator('.fields select option:checked').first().innerText()
assert.ok(label.includes(chosen))
await p.locator('input[list]').fill('贵州茅台')
await click('运行回测')
await p.getByText(/本次回测/).waitFor()
assert.equal(await p.locator('input[list]').inputValue(),'sh600519')
await p.locator('input[list]').fill('600000')
assert.equal(await p.getByText(/本次回测/).count(),0)
await click('策略实验室')
await p.locator('.rule input').first().fill('71')
await p.locator('.rule input').first().blur()
await p.getByText('高级编辑',{exact:false}).click()
assert.ok((await p.locator('textarea').first().inputValue()).includes('71'))
for(const width of [1360,390]){
await p.setViewportSize({width,height:850})
assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
}
assert.deepEqual(errors,[])
console.log("comparison, version, stock name, report invalidation, rule editing passed")
}finally{await browser.close()}
