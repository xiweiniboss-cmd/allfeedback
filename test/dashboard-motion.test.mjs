import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/dashboard-motion.js', import.meta.url), 'utf8');

function fixture() {
  const media = Object.assign(new EventTarget(), { matches: true });
  const document = Object.assign(new EventTarget(), { hidden: false });
  const animations = [];
  function animate(frames, options) {
    const job = Promise.withResolvers();
    const animation = { frames, options, finished: job.promise, cancel() {
      this.cancelled = true;
      job.reject(new Error('cancel'));
    } };
    animations.push(animation);
    return animation;
  }
  const motion = runInNewContext(source.replaceAll('export function ', 'function ') +
    '\n({chart, stats, reset, message})', {
      document, matchMedia: () => media, CSS: { supports: () => false },
    });
  const box = { getClientRects: () => [1], querySelector: () => ({ animate }) };
  return { media, document, motion, animations, animate, box };
}

test('图表只对变化的数据播放，登出清除上次值', () => {
  const { motion, animations, box } = fixture();
  motion.chart(box, ['1:4', '2:8']);
  motion.chart(box, ['1:4', '2:8']);
  assert.equal(animations.length, 1);
  motion.chart(box, ['1:4', '2:9']);
  assert.equal(animations.length, 2);
  motion.reset();
  assert.ok(animations.every(a => a.cancelled));
  motion.chart(box, ['1:4', '2:9']);
  assert.equal(animations.length, 3);
});

test('切到后台或开启减少动态效果，立即取消且不补播', () => {
  const { motion, animations, animate, document, media } = fixture();
  motion.message({ animate });
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.ok(animations[0].cancelled);
  motion.message({ animate });
  assert.equal(animations.length, 1);
  document.hidden = false;
  motion.message({ animate });
  media.matches = false;
  media.dispatchEvent(new Event('change'));
  assert.ok(animations[1].cancelled);
  motion.message({ animate });
  assert.equal(animations.length, 2);
});

test('平台排序改变时柱条按站点衔接，跳过未变值和零宽度', () => {
  const { motion, animate, animations, box } = fixture();
  const bar = (site, width) => ({ animate, closest: () => ({ dataset: { site } }), style: { width } });
  box.querySelectorAll = () => [];
  let bars = [bar('a', '100%'), bar('b', '25%')];
  const dist = { querySelectorAll: () => bars };
  motion.stats(box, dist);
  assert.equal(animations.length, 2);
  bars = [bar('b', '50%'), bar('a', '100%'), bar('c', '0%')];
  motion.stats(box, dist);
  assert.equal(animations.length, 3);
  assert.equal(animations[2].frames[0].transform, 'scaleX(0.5)');
});
