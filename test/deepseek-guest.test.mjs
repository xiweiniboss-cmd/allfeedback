import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const source=(start,end)=>app.slice(app.indexOf('  function '+start+'('),app.indexOf('  function '+end+'('));
const ui=runInNewContext(source('isWelcomeGuest','renderChatSessions')+
  source('chatTranscriptText','appendChatMessage')+
  '({visitorName,sessionLabel,chatTranscriptText})',{SITES:{deepseek:'DeepSeek'}});

test('只有可乐站登录页的新对话显示游客，列表可区分，复制记录保留双方称呼',()=>{
  const visitor={id:'ch_guest_test_1234567890abcdef',site:'deepseek',ip:'192.0.2.4'};
  assert.equal(ui.visitorName(visitor),'游客');
  assert.equal(ui.sessionLabel(visitor),'游客 · abcdef');
  const messages=[{sender:'user',body:'你好'},{sender:'admin',body:'收到'}];
  const transcript=ui.chatTranscriptText(visitor,messages);
  assert.match(transcript,/游客：你好/);
  assert.match(transcript,/站长：收到/);
  for(const other of [{...visitor,site:'weibo'},{...visitor,id:'ch_normal_1234567890abcdef'}]){
    assert.equal(ui.visitorName(other),'访客');
    assert.equal(ui.sessionLabel(other),other.ip);
    assert.match(ui.chatTranscriptText(other,messages),/访客：你好/);
  }
});
