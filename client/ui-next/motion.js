/* SPDX-License-Identifier: AGPL-3.0-only */
(() => {
  const engine = window.AverisAnime?.waapi;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const running = new Map();
  const enabled = () => engine && !reduced.matches && document.body.dataset.material !== 'performance';

  // Animate the incoming element only. Navigation, focus and disposal never wait for a frame.
  function enter(node, from = 'translateY(8px)', duration = 185, fade = true) {
    if (!node || !enabled()) return;
    running.get(node)?.complete();
    const animation = engine.animate(node, {
      transform: [from, 'none'], duration, ease: 'out(3)',
      ...(fade && {opacity:{from:.68,to:1,duration:125}}),
      onComplete(done) {
        if (running.get(node) !== done) return;
        node.style.removeProperty('transform');
        if (fade) node.style.removeProperty('opacity');
        running.delete(node);
      }
    });
    running.set(node, animation);
  }

  // Measure the displayed position, including unfinished movement, before a re-render.
  function tabRect(nav) {
    if (enabled()) return nav?.querySelector('.av-tab-line')?.getBoundingClientRect();
  }
  function tabs(previous, nav, content) {
    const next = nav.querySelector('[aria-current="page"],[aria-pressed="true"],.selected');
    nav.querySelector('.av-tab-line')?.remove();
    if (!next) return;
    const line = document.createElement('i');
    line.className = 'av-tab-line';
    next.append(line);
    if (!previous || !enabled()) return;
    const rect = line.getBoundingClientRect();
    const dx = previous.left - rect.left;
    const dy = previous.top - rect.top;
    if (!rect.width || !previous.width || (!dx && !dy)) return;
    enter(line, `translate(${dx}px,${dy}px) scaleX(${previous.width / rect.width})`, 215, false);
    if (dx) enter(content, `translateX(${-Math.sign(dx) * 9}px)`);
    else if (dy) enter(content, `translateY(${-Math.sign(dy) * 6}px)`);
  }
  reduced.addEventListener('change', () => {
    if (reduced.matches) for (const animation of running.values()) animation.complete();
  });
  window.AverisMotion = { enter, tabs, tabRect };
})();
