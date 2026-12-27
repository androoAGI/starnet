/* node test/concurrency-interactive-slots.test.js — reserved interactive concurrency slots in sidecar/concurrency.js.
   Verifies that background runs cannot starve interactive chat runs when the concurrency cap is saturated,
   while preserving 100% backwards compatibility when reserveInteractive is omitted or 0. Pure/deterministic. */
'use strict';
const A = require('./_assert.js');
const { makeConcurrencyGate } = require('../sidecar/concurrency.js');

function checkInvariant(g, label) {
  A.eq(g.activeInteractive() + g.activeBackground(), g.active(), label + ': activeInteractive + activeBackground === active');
  A.ok(g.activeInteractive() >= 0 && g.activeBackground() >= 0 && g.active() >= 0, label + ': counts never negative');
}

// ---- 1. Default / reserveInteractive=0 legacy parity ----
{
  for (const opts of [
    { max: 3 },
    { max: 3, reserveInteractive: 0 },
    { max: 3, reserveInteractive: -2 },
    { max: 3, reserveInteractive: NaN },
    { max: 3, reserveInteractive: Infinity },
    { max: 3, reserveInteractive: '2' },
    { max: 3, reserveInteractive: null }
  ]) {
    const g = makeConcurrencyGate(opts);
    A.eq(g.max(), 3, 'max is 3');
    A.eq(g.reservedInteractive(), 0, 'reserveInteractive resolves to 0 for ' + JSON.stringify(opts.reserveInteractive));
    A.ok(g.tryEnter('bg1'), 'legacy bg1 admitted');
    A.ok(g.tryEnter('bg2'), 'legacy bg2 admitted');
    A.ok(g.tryEnter('bg3'), 'legacy bg3 admitted (all 3 slots open to background when unreserved)');
    A.eq(g.tryEnter('bg4'), false, '4th distinct agent refused at max 3');
    A.eq(g.tryEnter('chat1', { interactive: true }), false, 'interactive also refused when unreserved gate is full');
    A.eq(g.active(), 3, 'active is 3');
    A.eq(g.activeBackground(), 3, 'all 3 are background');
    A.eq(g.activeInteractive(), 0, '0 interactive');
    checkInvariant(g, 'legacy-parity');
  }
}

// ---- 2. max=4, reserveInteractive=1: background capped at 3, slot 4 reserved for interactive ----
{
  const g = makeConcurrencyGate({ max: 4, reserveInteractive: 1 });
  A.eq(g.max(), 4, 'max is 4');
  A.eq(g.reservedInteractive(), 1, '1 slot reserved for interactive');

  A.ok(g.tryEnter('bg1'), 'bg1 admitted (1/3 bg)');
  A.ok(g.tryEnter('bg2', { interactive: false }), 'bg2 admitted (2/3 bg)');
  A.ok(g.tryEnter('bg3'), 'bg3 admitted (3/3 bg)');
  A.eq(g.active(), 3, '3 distinct agents active');
  A.eq(g.activeBackground(), 3, '3 background agents active');
  A.eq(g.activeInteractive(), 0, '0 interactive agents active');
  checkInvariant(g, 'max4-res1-bg-full');

  // 4th background agent MUST be refused to keep slot 4 open for interactive chat
  A.eq(g.canAdmit('bg4'), false, 'canAdmit refuses 4th background agent');
  A.eq(g.canAdmit('bg4', { interactive: false }), false, 'canAdmit explicit background refuses 4th bg agent');
  A.eq(g.tryEnter('bg4'), false, '4th background agent refused — slot 4 reserved for interactive');
  A.eq(g.active(), 3, 'refused bg4 takes no slot');
  A.eq(g.inFlight('bg4'), 0, 'refused bg4 has 0 inFlight');

  // Interactive chat agent IS admitted into slot 4
  A.eq(g.canAdmit('chat1', { interactive: true }), true, 'canAdmit allows interactive chat1 into reserved slot');
  A.ok(g.tryEnter('chat1', { interactive: true }), 'interactive chat1 admitted into reserved slot 4');
  A.eq(g.active(), 4, '4 distinct agents active (3 bg + 1 interactive)');
  A.eq(g.activeBackground(), 3, '3 background active');
  A.eq(g.activeInteractive(), 1, '1 interactive active');
  checkInvariant(g, 'max4-res1-full');

  // Now gate is completely saturated (4/4) — neither new interactive nor new background enters
  A.eq(g.canAdmit('chat2', { interactive: true }), false, '2nd interactive refused when all 4 slots are full');
  A.eq(g.tryEnter('chat2', { interactive: true }), false, 'tryEnter refuses 2nd interactive at 4/4');
  A.eq(g.canAdmit('bg4'), false, 'bg4 still refused at 4/4');
  A.eq(g.tryEnter('bg4'), false, 'tryEnter refuses bg4 at 4/4');

  // One background leaves -> background drops to 2 (< 3) and total drops to 3 (< 4) -> new bg4 CAN enter
  g.leave('bg3');
  A.eq(g.active(), 3, 'active drops to 3 after bg3 leaves');
  A.eq(g.activeBackground(), 2, 'activeBackground drops to 2');
  A.eq(g.activeInteractive(), 1, 'chat1 still interactive');
  A.eq(g.canAdmit('bg4'), true, 'bg4 can enter once a background slot frees');
  A.ok(g.tryEnter('bg4'), 'bg4 admitted into freed background slot');
  A.eq(g.active(), 4, 'back to 4 (3 bg + 1 interactive)');
  checkInvariant(g, 'max4-res1-bg-replaced');

  // Interactive chat1 leaves -> active=3, activeBackground=3 -> slot 4 again protected from bg5
  g.leave('chat1', { interactive: true });
  A.eq(g.active(), 3, 'active drops to 3 when chat1 leaves');
  A.eq(g.activeInteractive(), 0, 'activeInteractive drops to 0');
  A.eq(g.activeBackground(), 3, 'activeBackground stays 3');
  A.eq(g.tryEnter('bg5'), false, 'bg5 refused — slot 4 stays reserved for interactive');
  A.ok(g.tryEnter('chat2', { interactive: true }), 'chat2 admitted into the freed reserved slot');
  checkInvariant(g, 'max4-res1-int-replaced');
}

// ---- 3. max=4, reserveInteractive=2 & interactive can use ALL max slots ----
{
  const g = makeConcurrencyGate({ max: 4, reserveInteractive: 2 });
  A.eq(g.reservedInteractive(), 2, '2 slots reserved');
  A.ok(g.tryEnter('bg1'), 'bg1 admitted (1/2 bg)');
  A.ok(g.tryEnter('bg2'), 'bg2 admitted (2/2 bg)');
  A.eq(g.tryEnter('bg3'), false, 'bg3 refused when 2 of 4 slots are reserved');
  A.ok(g.tryEnter('chat1', { interactive: true }), 'chat1 admitted into slot 3');
  A.ok(g.tryEnter('chat2', { interactive: true }), 'chat2 admitted into slot 4');
  A.eq(g.active(), 4, '4 total');
  A.eq(g.activeBackground(), 2, '2 bg');
  A.eq(g.activeInteractive(), 2, '2 interactive');
  checkInvariant(g, 'max4-res2');

  // Interactive is NOT capped at reserved: interactive runs may occupy all 4 slots
  const g2 = makeConcurrencyGate({ max: 4, reserveInteractive: 1 });
  for (let i = 1; i <= 4; i++) A.ok(g2.tryEnter('chat' + i, { interactive: true }), 'interactive chat' + i + ' admitted');
  A.eq(g2.active(), 4, 'all 4 slots held by interactive agents');
  A.eq(g2.activeInteractive(), 4, '4 interactive agents');
  A.eq(g2.activeBackground(), 0, '0 background agents');
  A.eq(g2.tryEnter('chat5', { interactive: true }), false, '5th interactive refused at max 4');
  A.eq(g2.tryEnter('bg1'), false, 'bg1 refused while 4 interactive agents hold all slots');
  checkInvariant(g2, 'max4-all-interactive');
}

// ---- 4. max=2 and clamping of over-large / fractional reserveInteractive ----
{
  const g = makeConcurrencyGate({ max: 2, reserveInteractive: 1 });
  A.eq(g.reservedInteractive(), 1, 'max=2, reserveInteractive=1 -> reserved=1');
  A.ok(g.tryEnter('bg1'), 'bg1 gets the 1 background slot');
  A.eq(g.tryEnter('bg2'), false, 'bg2 refused — slot 2 reserved for interactive');
  A.ok(g.tryEnter('chat1', { interactive: true }), 'chat1 gets reserved slot 2');
  A.eq(g.active(), 2, '2 active');
  checkInvariant(g, 'max2-res1');

  // Over-large reserveInteractive is clamped to max - 1 so background always retains >= 1 slot
  const clamped2 = makeConcurrencyGate({ max: 2, reserveInteractive: 5 });
  A.eq(clamped2.reservedInteractive(), 1, 'max=2, reserveInteractive=5 clamped to 1');
  A.ok(clamped2.tryEnter('bg1'), 'background still gets 1 slot after clamping');
  A.eq(clamped2.tryEnter('bg2'), false, '2nd background refused');
  A.ok(clamped2.tryEnter('chat1', { interactive: true }), 'interactive gets 2nd slot');

  const clamped4 = makeConcurrencyGate({ max: 4, reserveInteractive: 99 });
  A.eq(clamped4.reservedInteractive(), 3, 'max=4, reserveInteractive=99 clamped to max-1 = 3');
  A.ok(clamped4.tryEnter('bg1'), '1 background slot preserved at max=4 even when reserveInteractive=99');
  A.eq(clamped4.tryEnter('bg2'), false, '2nd background refused when 3 of 4 slots reserved');
  A.ok(clamped4.tryEnter('c1', { interactive: true }), 'c1 admitted');
  A.ok(clamped4.tryEnter('c2', { interactive: true }), 'c2 admitted');
  A.ok(clamped4.tryEnter('c3', { interactive: true }), 'c3 admitted');
  A.eq(clamped4.active(), 4, 'all 4 slots used (1 bg + 3 interactive)');

  // Fractional reserveInteractive floors cleanly
  const frac = makeConcurrencyGate({ max: 4, reserveInteractive: 2.9 });
  A.eq(frac.reservedInteractive(), 2, 'fractional 2.9 floors to 2');
}

// ---- 5. max=1 edge case: effective reservation is 0 (never starve background completely) ----
{
  const g = makeConcurrencyGate({ max: 1, reserveInteractive: 1 });
  A.eq(g.max(), 1, 'max is 1');
  A.eq(g.reservedInteractive(), 0, 'max=1 clamps effective reservation to 0 so background can still run');
  A.ok(g.tryEnter('bg1'), 'bg1 admitted into the single slot at max=1');
  A.eq(g.tryEnter('chat1', { interactive: true }), false, 'different agent refused while max=1 slot is occupied');
  A.ok(g.tryEnter('bg1', { interactive: true }), 'same agent re-entry allowed at max=1');
  A.eq(g.active(), 1, 'still 1 distinct agent');
  A.eq(g.activeInteractive(), 1, 'bg1 upgraded to interactive');
  A.eq(g.activeBackground(), 0, '0 background while bg1 has an interactive run');
  g.leave('bg1', { interactive: true });
  A.eq(g.activeInteractive(), 0, 'bg1 downgraded back to background');
  A.eq(g.activeBackground(), 1, '1 background again');
  g.leave('bg1');
  A.eq(g.active(), 0, 'slot freed');
  A.ok(g.tryEnter('chat1', { interactive: true }), 'chat1 admitted once slot is free');
  checkInvariant(g, 'max1-edge');

  const gHigh = makeConcurrencyGate({ max: 1, reserveInteractive: 10 });
  A.eq(gHigh.reservedInteractive(), 0, 'max=1 with reserveInteractive=10 still clamps to 0');
}

// ---- 6. max=0 / unlimited: reservation is a no-op, counts still accurate ----
{
  for (const opts of [
    { max: 0, reserveInteractive: 2 },
    { reserveInteractive: 2 },
    { max: -5, reserveInteractive: 2 },
    { max: Infinity, reserveInteractive: 2 }
  ]) {
    const g = makeConcurrencyGate(opts);
    A.eq(g.max(), 0, 'unlimited max reports 0');
    A.eq(g.reservedInteractive(), 0, 'unlimited gate has 0 effective reservation');
    for (let i = 1; i <= 10; i++) A.ok(g.tryEnter('bg' + i), 'unlimited admits bg' + i);
    for (let i = 1; i <= 5; i++) A.ok(g.tryEnter('chat' + i, { interactive: true }), 'unlimited admits chat' + i);
    A.eq(g.active(), 15, '15 distinct active');
    A.eq(g.activeBackground(), 10, '10 background active');
    A.eq(g.activeInteractive(), 5, '5 interactive active');
    checkInvariant(g, 'unlimited');
  }
}

// ---- 7. Re-entrant same-agent admission under cap & reserved saturation ----
{
  const g = makeConcurrencyGate({ max: 4, reserveInteractive: 1 });
  g.tryEnter('bg1'); g.tryEnter('bg2'); g.tryEnter('bg3');
  A.eq(g.canAdmit('bg4'), false, 'new bg4 refused');
  A.eq(g.canAdmit('bg1'), true, 'already-admitted bg1 re-entry allowed even when bg cap saturated');
  A.ok(g.tryEnter('bg1'), 'bg1 2nd background run admitted');
  A.eq(g.inFlight('bg1'), 2, 'bg1 inFlight is 2');
  A.eq(g.active(), 3, 'still 3 distinct agents');

  g.tryEnter('chat1', { interactive: true }); // now 4/4
  A.eq(g.canAdmit('chat1', { interactive: true }), true, 'chat1 re-entry allowed at 4/4');
  A.ok(g.tryEnter('chat1', { interactive: true }), 'chat1 2nd interactive run admitted at 4/4');
  A.eq(g.inFlight('chat1'), 2, 'chat1 inFlight is 2');
  A.eq(g.active(), 4, 'still 4 distinct agents');
  checkInvariant(g, 'reentrant');
}

// ---- 8. Same-agent upgrades (bg -> interactive) and downgrades (interactive -> bg) ----
{
  const g = makeConcurrencyGate({ max: 4, reserveInteractive: 1 });
  // Background -> interactive upgrade on same agent
  A.ok(g.tryEnter('a'), 'a enters background');
  A.eq(g.activeBackground(), 1, 'a starts background');
  A.eq(g.activeInteractive(), 0, '0 interactive');

  A.ok(g.tryEnter('a', { interactive: true }), 'a gets concurrent interactive run');
  A.eq(g.inFlight('a'), 2, 'a has 2 runs in flight');
  A.eq(g.active(), 1, 'still 1 distinct agent');
  A.eq(g.activeInteractive(), 1, 'a upgraded to interactive');
  A.eq(g.activeBackground(), 0, '0 background');
  checkInvariant(g, 'upgrade-bg-to-int');

  // Downgrade back to background when interactive run ends
  g.leave('a', { interactive: true });
  A.eq(g.inFlight('a'), 1, 'a has 1 run left');
  A.eq(g.activeInteractive(), 0, 'a downgraded back to background');
  A.eq(g.activeBackground(), 1, '1 background');
  checkInvariant(g, 'downgrade-int-to-bg');

  g.leave('a', { interactive: false });
  A.eq(g.active(), 0, 'a released completely');
  A.eq(g.inFlight('a'), 0, 'a inFlight 0');
  checkInvariant(g, 'after-upgrade-release');

  // Interactive -> background on same agent: stays interactive while interactive run lives
  A.ok(g.tryEnter('b', { interactive: true }), 'b enters interactive');
  A.ok(g.tryEnter('b', { interactive: false }), 'b gets concurrent background run');
  A.eq(g.inFlight('b'), 2, 'b inFlight 2');
  A.eq(g.activeInteractive(), 1, 'b stays classified interactive');
  A.eq(g.activeBackground(), 0, '0 background');
  g.leave('b', { interactive: false });
  A.eq(g.inFlight('b'), 1, 'b inFlight 1 after bg run leaves');
  A.eq(g.activeInteractive(), 1, 'b still interactive');
  A.eq(g.activeBackground(), 0, 'still 0 background');
  g.leave('b', { interactive: true });
  A.eq(g.active(), 0, 'b fully released');
  A.eq(g.activeInteractive(), 0, '0 interactive');
  checkInvariant(g, 'int-plus-bg-release');

  // Upgrade frees a background slot under cap=4, reserved=1
  g.tryEnter('bg1'); g.tryEnter('bg2'); g.tryEnter('bg3');
  A.eq(g.tryEnter('bg4'), false, 'bg4 refused with 3 background agents');
  A.ok(g.tryEnter('bg1', { interactive: true }), 'bg1 upgrades to interactive');
  A.eq(g.activeBackground(), 2, 'activeBackground dropped to 2');
  A.eq(g.activeInteractive(), 1, 'activeInteractive rose to 1');
  A.ok(g.tryEnter('bg4'), 'bg4 now admitted (1 interactive + 3 background = 4)');
  A.eq(g.active(), 4, '4 active');
  // When bg1 interactive run finishes while bg1 bg run lives, in-flight runs are not evicted and invariants hold
  g.leave('bg1', { interactive: true });
  A.eq(g.active(), 4, '4 still active');
  A.eq(g.activeInteractive(), 0, '0 interactive');
  A.eq(g.activeBackground(), 4, '4 background in flight');
  checkInvariant(g, 'upgrade-then-downgrade-under-cap');
  g.leave('bg4');
  A.eq(g.tryEnter('bg5'), false, 'once down to 3 bg, bg5 is again refused to protect slot 4');
}

// ---- 9. Balanced & unbalanced leave() handling (including omitted leaveOpts) ----
{
  const g = makeConcurrencyGate({ max: 4, reserveInteractive: 1 });

  // Single interactive run released via 1-arg legacy leave(agentId)
  A.ok(g.tryEnter('chat1', { interactive: true }), 'chat1 enters interactive');
  A.eq(g.activeInteractive(), 1, 'chat1 interactive');
  g.leave('chat1'); // omitted leaveOpts
  A.eq(g.active(), 0, '1-arg leave clears single interactive run');
  A.eq(g.activeInteractive(), 0, 'activeInteractive drops to 0');
  A.eq(g.activeBackground(), 0, 'activeBackground is 0');
  A.eq(g.inFlight('chat1'), 0, 'inFlight is 0');

  // Two interactive runs released via 1-arg leave(agentId) x2
  g.tryEnter('chat2', { interactive: true });
  g.tryEnter('chat2', { interactive: true });
  g.leave('chat2');
  A.eq(g.inFlight('chat2'), 1, '1 run remains after first 1-arg leave');
  A.eq(g.activeInteractive(), 1, 'still interactive while 1 run remains');
  g.leave('chat2');
  A.eq(g.active(), 0, 'slot cleared after 2nd 1-arg leave');
  A.eq(g.activeInteractive(), 0, 'activeInteractive drops to 0');

  // Mixed interactive + background released via 1-arg leave(agentId) x2
  g.tryEnter('mix', { interactive: true });
  g.tryEnter('mix');
  g.leave('mix');
  A.eq(g.inFlight('mix'), 1, 'mix has 1 run left');
  g.leave('mix');
  A.eq(g.active(), 0, 'mix slot + interactive count drop to 0 when total hits 0');
  A.eq(g.activeInteractive(), 0, 'activeInteractive is 0');
  A.eq(g.activeBackground(), 0, 'activeBackground is 0');

  // Unbalanced interactive leave on background-only runs never underflows
  g.tryEnter('bgOnly');
  g.tryEnter('bgOnly');
  g.leave('bgOnly', { interactive: true }); // mismatched flag on bg run
  A.eq(g.inFlight('bgOnly'), 1, 'total decremented to 1');
  A.eq(g.activeInteractive(), 0, 'interactive did not underflow below 0');
  A.eq(g.activeBackground(), 1, 'still classified background');
  g.leave('bgOnly', { interactive: true });
  A.eq(g.active(), 0, 'cleaned up on last leave');
  checkInvariant(g, 'unbalanced-int-leave-on-bg');

  // Unbalanced background leave on 2 interactive runs clamps interactive <= total
  g.tryEnter('intOnly', { interactive: true });
  g.tryEnter('intOnly', { interactive: true });
  g.leave('intOnly', { interactive: false }); // total 2->1, interactive clamped 2->1
  A.eq(g.inFlight('intOnly'), 1, 'total is 1');
  A.eq(g.activeInteractive(), 1, 'still interactive');
  g.leave('intOnly', { interactive: true });
  A.eq(g.active(), 0, 'deleted cleanly on final leave');
  A.eq(g.activeInteractive(), 0, 'interactive is 0');

  // Unknown / extra leaves are harmless no-ops
  g.leave('ghost');
  g.leave('ghost', { interactive: true });
  g.leave('intOnly');
  g.leave('intOnly', { interactive: true });
  A.eq(g.active(), 0, 'extra leaves remain harmless no-ops');
  checkInvariant(g, 'unbalanced-ghost-leaves');
}

// ---- 10. canAdmit() purity and exact parity with tryEnter() ----
{
  const g = makeConcurrencyGate({ max: 3, reserveInteractive: 1 });
  const steps = [
    ['enter', 'bg1', undefined],
    ['enter', 'bg2', { interactive: false }],
    ['enter', 'bg3', undefined],                  // refused (bg cap = 2)
    ['enter', 'bg1', undefined],                  // re-entrant bg1 admitted
    ['enter', 'chat1', { interactive: true }],    // admitted into slot 3
    ['enter', 'chat2', { interactive: true }],    // refused (3/3)
    ['enter', 'bg3', { interactive: false }],     // refused (3/3)
    ['enter', 'chat1', { interactive: false }],   // re-entrant chat1 admitted
    ['leave', 'bg2', { interactive: false }],
    ['enter', 'bg3', undefined],                  // admitted (bg=1 -> 2, total=2 -> 3)
    ['leave', 'chat1', { interactive: false }],
    ['leave', 'chat1', { interactive: true }],
    ['enter', 'bg4', undefined],                  // refused (bg=2)
    ['enter', 'chat2', { interactive: true }]     // admitted into slot 3
  ];

  for (let i = 0; i < steps.length; i++) {
    const [op, id, opts] = steps[i];
    if (op === 'leave') {
      g.leave(id, opts);
      checkInvariant(g, 'parity-leave-' + i);
      continue;
    }
    const snapBefore = [g.active(), g.activeInteractive(), g.activeBackground(), g.inFlight(id)];
    const preview1 = g.canAdmit(id, opts);
    const preview2 = g.canAdmit(id, opts);
    const snapAfterPreview = [g.active(), g.activeInteractive(), g.activeBackground(), g.inFlight(id)];
    A.eq(preview1, preview2, 'step ' + i + ': canAdmit is idempotent');
    A.eq(JSON.stringify(snapAfterPreview), JSON.stringify(snapBefore), 'step ' + i + ': canAdmit does not mutate gate state');
    const actual = g.tryEnter(id, opts);
    A.eq(actual, preview1, 'step ' + i + ': tryEnter matches canAdmit (' + id + ')');
    checkInvariant(g, 'parity-enter-' + i);
  }
}

// ---- 11. agentId coercion parity (null, undefined, numbers) ----
{
  const g = makeConcurrencyGate({ max: 2, reserveInteractive: 1 });
  A.eq(g.canAdmit(42), true, 'numeric id canAdmit');
  A.ok(g.tryEnter(42), 'numeric id enters');
  A.eq(g.inFlight('42'), 1, 'stringified lookup matches numeric entry');
  A.eq(g.canAdmit(null, { interactive: true }), true, 'null id canAdmit interactive');
  A.ok(g.tryEnter(null, { interactive: true }), 'null id enters as empty string');
  A.eq(g.inFlight(''), 1, 'null normalizes to empty string');
  A.eq(g.inFlight(undefined), 1, 'undefined also normalizes to empty string');
  A.eq(g.active(), 2, '2 distinct normalized agents');
  g.leave('42');
  g.leave(undefined, { interactive: true });
  A.eq(g.active(), 0, 'normalized leaves clear both slots');
  checkInvariant(g, 'id-normalization');
}

A.report('concurrency-interactive-slots.test');
