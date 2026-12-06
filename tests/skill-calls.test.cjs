const {test}=require('node:test');
const assert=require('node:assert/strict');
const {compactSkillCall}=require('../dist/sync/normalize');
const call='<skill name="untangle-codebase" location="/home/u/.pi/agent/git/skills/untangle-codebase/SKILL.md">\nReferences are relative to …\n\nStart a thorough refactor…\n</skill>';
test('a pi skill call becomes the fact of the call plus the request; other text is unchanged',()=>{
 assert.equal(compactSkillCall(call),'Used skill "untangle-codebase" (/home/u/.pi/agent/git/skills/untangle-codebase/SKILL.md). Its instructions are omitted here.');
 assert.equal(compactSkillCall(call+'\nOnly the parser, please.'),'Used skill "untangle-codebase" (/home/u/.pi/agent/git/skills/untangle-codebase/SKILL.md). Its instructions are omitted here.\nOnly the parser, please.');
 assert.match(compactSkillCall(call.slice(0,120)+'\n[excerpt truncated]'),/^Used skill "untangle-codebase" .*omitted here\.$/,'text cut before the closing tag');
 for(const text of ['Please run <skill name="x" location="y">','Plain request','<skill name="bad name" location="y">body</skill>'])assert.equal(compactSkillCall(text),text);
});
