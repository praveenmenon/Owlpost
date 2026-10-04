// @ts-nocheck
/* eslint-disable */
/* Animation timelines for the four demo modules, ported from the redesign mockup
   (docs/website-redesign-mockups/owlpost-home.html). Kept verbatim except for a
   cancellation guard so the loops stop when the component unmounts. */
export function initHomeAnimations(): () => void {
  var _cancelled = false;
  var _timers: any[] = [];
  var grpcInterval: any = null;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function wait(ms){ return new Promise(function(r){ var id = setTimeout(function(){ if (!_cancelled) r(undefined); }, ms); _timers.push(id); }); }

  function makeCursor(stage, cursorId, ringId){
    var cursor = document.getElementById(cursorId || 'demoCursor');
    var ring = document.getElementById(ringId || 'clickRing');
    if (!stage || !cursor) return null;
    return {
      show: function(){ cursor.classList.add('show'); },
      hide: function(){ cursor.classList.remove('show','clicking'); },
      moveTo: function(el, ox, oy){
        var r = el.getBoundingClientRect();
        var s = stage.getBoundingClientRect();
        cursor.style.left = (r.left - s.left + (ox == null ? r.width * 0.55 : ox)) + 'px';
        cursor.style.top = (r.top - s.top + (oy == null ? r.height * 0.55 : oy)) + 'px';
      },
      click: function(){
        cursor.classList.add('clicking');
        if (ring){
          ring.style.left = cursor.style.left;
          ring.style.top = cursor.style.top;
          ring.classList.remove('pop');
          void ring.offsetWidth;
          ring.classList.add('pop');
        }
        return wait(180).then(function(){ cursor.classList.remove('clicking'); });
      }
    };
  }

  /* ---- Animation 2: progressive type recognition + cursor interactions ---- */
  function runProtoAnim(){
    var stage = document.getElementById('protoStage');
    var drop = document.getElementById('protoDrop');
    var file = document.getElementById('protoFile');
    var status = document.getElementById('protoStatus');
    var discover = document.getElementById('protoDiscover');
    var typeScan = document.getElementById('typeScan');
    var bodyEditor = document.getElementById('bodyEditor');
    var oneofSelect = document.getElementById('oneofSelect');
    var oneofMenu = document.getElementById('oneofMenu');
    var enumPill = document.getElementById('enumPill');
    var enumPillText = document.getElementById('enumPillText');
    var enumMenu = document.getElementById('enumMenu');
    var oneofPanel = document.getElementById('oneofPanel');
    var oneofActiveField = document.getElementById('oneofActiveField');
    var branchEmail = document.getElementById('branchEmail');
    var branchSms = document.getElementById('branchSms');
    var branchPush = document.getElementById('branchPush');
    var protoPicker = document.getElementById('protoPicker');
    var protoPickerDemo = document.getElementById('protoPickerDemo');
    var bodyFqn = document.getElementById('bodyFqn');
    var bodyEmpty = document.getElementById('bodyEmpty');
    var protoRequestCreate = document.getElementById('protoRequestCreate');
    var cursor = makeCursor(stage);
    var requestFqn = 'demo.v1.CreateUserRequest';
    if (!drop) return;

    var oneofBranches = {
      notification_email: branchEmail,
      notification_sms: branchSms,
      notification_push_token: branchPush
    };

    var enumMenuHome = enumMenu ? enumMenu.parentElement : null;

    async function scrollBodyToEl(el, opts){
      if (!bodyEditor || !el || !bodyEditor.classList.contains('show')) return;
      opts = opts || {};
      var pad = opts.pad != null ? opts.pad : 40;
      await new Promise(function(r){ requestAnimationFrame(function(){ requestAnimationFrame(r); }); });
      var cRect = bodyEditor.getBoundingClientRect();
      var eRect = el.getBoundingClientRect();
      var relTop = eRect.top - cRect.top + bodyEditor.scrollTop;
      var relBottom = relTop + eRect.height;
      var viewTop = bodyEditor.scrollTop;
      var viewBottom = viewTop + bodyEditor.clientHeight;
      var targetTop;
      if (opts.align === 'end' || opts.align === 'bottom'){
        targetTop = relBottom - bodyEditor.clientHeight + pad;
      } else if (opts.align === 'center'){
        targetTop = relTop - (bodyEditor.clientHeight - eRect.height) / 2;
      } else if (relTop < viewTop + pad){
        targetTop = relTop - pad;
      } else if (relBottom > viewBottom - pad){
        targetTop = relBottom - bodyEditor.clientHeight + pad;
      } else {
        return;
      }
      var maxTop = Math.max(0, bodyEditor.scrollHeight - bodyEditor.clientHeight);
      targetTop = Math.max(0, Math.min(targetTop, maxTop));
      if (Math.abs(targetTop - viewTop) < 2) return;
      var behavior = reduce ? 'auto' : 'smooth';
      bodyEditor.scrollTo({ top: targetTop, behavior: behavior });
      await wait(behavior === 'smooth' ? 420 : 60);
    }
    async function scrollBodyToOneof(){
      var target = oneofPanel && oneofPanel.classList.contains('in') ? oneofPanel : (oneofSelect || bodyEditor.querySelector('.oneof-row'));
      await scrollBodyToEl(target, { pad: 24, align: 'end' });
    }

    function litType(type){
      if (!typeScan || !type) return;
      var chip = typeScan.querySelector('[data-type="' + type + '"]');
      if (chip) chip.classList.add('lit');
    }
    function resetTypes(){
      if (typeScan) typeScan.querySelectorAll('.type-chip').forEach(function(c){ c.classList.remove('lit'); });
    }
    function closeFieldMenu(menu, anchor){
      if (!menu) return;
      menu.classList.remove('open');
      menu.style.left = '';
      menu.style.top = '';
      menu.querySelectorAll('.opt').forEach(function(o){ o.classList.remove('hover'); });
      if (anchor) anchor.classList.remove('open','pressed');
      if (menu === enumMenu){
        if (enumMenuHome && menu.parentElement !== enumMenuHome) enumMenuHome.appendChild(menu);
        if (enumPill && enumPill.parentElement) enumPill.parentElement.classList.remove('menu-open');
      }
    }
    function openFieldMenu(menu, anchor){
      if (!menu || !anchor) return;
      closeFieldMenu(enumMenu, enumPill);
      closeFieldMenu(oneofMenu, oneofSelect);
      if (stage){
        var r = anchor.getBoundingClientRect();
        var s = stage.getBoundingClientRect();
        if (menu === enumMenu){
          stage.appendChild(menu);
          if (anchor.parentElement) anchor.parentElement.classList.add('menu-open');
        }
        menu.style.left = (r.left - s.left) + 'px';
        menu.style.top = (r.bottom - s.top + 4) + 'px';
      }
      menu.classList.add('open');
      anchor.classList.add('open');
    }
    function setEnum(val){
      if (enumPillText) enumPillText.textContent = val;
      if (!enumMenu) return;
      enumMenu.querySelectorAll('.opt').forEach(function(o){
        var on = o.getAttribute('data-val') === val;
        o.classList.toggle('selected', on);
        o.querySelector('.tick').textContent = on ? '✓' : '';
      });
    }
    function setOneof(val){
      if (!oneofSelect || !oneofMenu) return;
      oneofSelect.textContent = '◆ ' + val;
      oneofMenu.querySelectorAll('.opt').forEach(function(o){
        var on = o.getAttribute('data-val') === val;
        o.classList.toggle('selected', on);
        o.querySelector('.tick').textContent = on ? '✓' : '';
      });
      if (oneofActiveField) oneofActiveField.textContent = val;
      showOneofBranch(val);
    }
    function showOneofBranch(val){
      Object.keys(oneofBranches).forEach(function(key){
        var el = oneofBranches[key];
        if (!el) return;
        el.classList.remove('in','out');
        if (key === val) el.classList.add('in');
      });
      if (oneofPanel) oneofPanel.classList.add('in');
    }
    function resetProtoImport(){
      if (protoPicker) protoPicker.classList.remove('in');
      if (protoPickerDemo) protoPickerDemo.classList.remove('hover','selected');
    }
    async function selectProtoFile(){
      if (reduce){ file.classList.add('in'); return; }
      if (!cursor){
        file.classList.add('in');
        return;
      }
      cursor.show();
      cursor.moveTo(drop);
      await wait(450);
      await cursor.click();
      drop.classList.add('active');
      if (protoPicker) protoPicker.classList.add('in');
      await wait(520);
      var row = protoPickerDemo;
      if (row){
        cursor.moveTo(row, 48, 14);
        await wait(420);
        row.classList.add('hover');
        await cursor.click();
        row.classList.add('selected');
        await wait(320);
        row.classList.remove('hover');
      }
      if (protoPicker) protoPicker.classList.remove('in');
      drop.classList.remove('active');
      file.classList.add('in');
      cursor.hide();
    }
    async function selectRequestType(){
      if (reduce){
        if (bodyFqn){ bodyFqn.textContent = requestFqn; bodyFqn.classList.remove('empty'); }
        return;
      }
      if (!cursor || !protoRequestCreate){
        if (bodyFqn){ bodyFqn.textContent = requestFqn; bodyFqn.classList.remove('empty'); }
        return;
      }
      cursor.show();
      cursor.moveTo(protoRequestCreate, 40, 16);
      await wait(420);
      protoRequestCreate.classList.add('hover');
      await wait(220);
      await cursor.click();
      protoRequestCreate.classList.remove('hover');
      protoRequestCreate.classList.add('active');
      if (bodyFqn){
        bodyFqn.textContent = requestFqn;
        bodyFqn.classList.remove('empty');
      }
      await wait(380);
      cursor.hide();
    }
    function reset(){
      if (cursor) cursor.hide();
      closeFieldMenu(enumMenu, enumPill);
      closeFieldMenu(oneofMenu, oneofSelect);
      drop.classList.remove('active');
      file.classList.remove('in');
      resetProtoImport();
      discover.classList.remove('in');
      if (protoRequestCreate) protoRequestCreate.classList.remove('active','hover');
      if (bodyFqn){ bodyFqn.textContent = '—'; bodyFqn.classList.add('empty'); }
      if (bodyEmpty) bodyEmpty.classList.remove('hide');
      if (bodyEditor) bodyEditor.classList.remove('show');
      if (typeScan) typeScan.classList.remove('in');
      resetTypes();
      if (status){ status.textContent = 'parsing…'; status.className = 'status parsing'; }
      if (bodyEditor) bodyEditor.querySelectorAll('.body-line[data-reveal]').forEach(function(l){ l.classList.remove('in','flash'); });
      if (bodyEditor) bodyEditor.scrollTop = 0;
      setEnum('USER_STATUS_ACTIVE');
      setOneof('notification_email');
      if (oneofPanel) oneofPanel.classList.remove('in');
    }
    async function revealLines(){
      if (!bodyEditor) return;
      if (bodyEmpty) bodyEmpty.classList.add('hide');
      bodyEditor.classList.add('show');
      var lines = bodyEditor.querySelectorAll('.body-line[data-reveal]');
      var seenTypes = {};
      for (var i = 0; i < lines.length; i++){
        var line = lines[i];
        line.classList.add('in');
        var t = line.getAttribute('data-type');
        if (t && !seenTypes[t]){ seenTypes[t] = true; litType(t); }
        line.classList.add('flash');
        if (i > 2) await scrollBodyToEl(line, { pad: 36 });
        await wait(220);
        line.classList.remove('flash');
      }
      if (oneofPanel) oneofPanel.classList.add('in');
      await wait(280);
      await scrollBodyToOneof();
    }
    async function interactFieldMenu(anchor, menu, targetVal, applyVal){
      if (!cursor || !anchor || !menu) return;
      cursor.show();
      await wait(300);
      await scrollBodyToEl(anchor, { pad: 52 });
      cursor.moveTo(anchor);
      await wait(450);
      await cursor.click();
      openFieldMenu(menu, anchor);
      await wait(900);
      var targetOpt = menu.querySelector('[data-val="' + targetVal + '"]');
      if (targetOpt){
        await scrollBodyToEl(anchor, { pad: 72, align: 'center' });
        cursor.moveTo(targetOpt, 24, 14);
        await wait(500);
        menu.querySelectorAll('.opt').forEach(function(o){ o.classList.remove('hover'); });
        targetOpt.classList.add('hover');
        await cursor.click();
        await wait(350);
      }
      closeFieldMenu(menu, anchor);
      applyVal(targetVal);
      if (anchor === oneofSelect) await scrollBodyToOneof();
      await wait(anchor === oneofSelect ? 350 : 550);
    }
    async function interactEnum(targetVal){
      await interactFieldMenu(enumPill, enumMenu, targetVal, setEnum);
    }
    async function interactOneof(targetVal){
      await interactFieldMenu(oneofSelect, oneofMenu, targetVal, setOneof);
    }

    async function loop(){
      if (reduce){
        file.classList.add('in');
        if (status){ status.textContent = 'compiled'; status.className = 'status ok'; }
        discover.classList.add('in');
        if (protoRequestCreate) protoRequestCreate.classList.add('active');
        if (bodyFqn){ bodyFqn.textContent = requestFqn; bodyFqn.classList.remove('empty'); }
        if (bodyEmpty) bodyEmpty.classList.add('hide');
        if (bodyEditor) bodyEditor.classList.add('show');
        if (bodyEditor) bodyEditor.querySelectorAll('.body-line[data-reveal]').forEach(function(l){ l.classList.add('in'); });
        if (typeScan){ typeScan.classList.add('in'); typeScan.querySelectorAll('.type-chip').forEach(function(c){ c.classList.add('lit'); }); }
        if (oneofPanel) oneofPanel.classList.add('in');
        return;
      }
      reset();
      await wait(1000);
      await selectProtoFile();
      await wait(350);
      if (status){ status.textContent = 'compiled'; status.className = 'status ok'; }
      discover.classList.add('in');
      await wait(650);
      await selectRequestType();
      if (typeScan) typeScan.classList.add('in');
      await wait(450);
      await revealLines();
      await wait(500);
      await interactEnum('USER_STATUS_SUSPENDED');
      await interactEnum('USER_STATUS_INACTIVE');
      await interactOneof('notification_sms');
      await interactOneof('notification_push_token');
      await interactOneof('notification_email');
      if (cursor) cursor.hide();
      await wait(1400);
      loop();
    }
    loop();
  }

  /* ---- Animation 3: gRPC mode tabs + feed reveal ---- */
  var grpcTabCleanups: Array<() => void> = [];

  function initGrpcDemo(){
    var tabs = document.querySelectorAll('.grpc-tab');
    var flows = document.querySelectorAll('.grpc-flow');
    var modes = ['unary','server','client','bidi'];
    var current = 'unary';

    // Timing for one sent/received round trip through the pipes.
    var TRAVEL = 1150;   // packet crossing time (ms)
    var GAP = 700;       // pause between consecutive messages (ms)
    var HOLD = 2600;     // hold on the completed flow before advancing (ms)

    // Token guards each running sequence so a mode switch cancels the old one.
    var seqToken = 0;
    var seqTimers: any[] = [];
    var advanceTimer: any = null;

    function clearSeq(){
      seqTimers.forEach(function(id){ clearTimeout(id); });
      seqTimers = [];
      if (advanceTimer){ clearTimeout(advanceTimer); advanceTimer = null; }
    }

    function at(ms, token, fn){
      var id = setTimeout(function(){
        if (!_cancelled && token === seqToken) fn();
      }, ms);
      seqTimers.push(id);
      _timers.push(id);
    }

    function firePkt(pkt){
      if (!pkt) return;
      pkt.classList.remove('fire');
      pkt.style.animationDelay = '0s';
      pkt.style.setProperty('--pkt-dur', TRAVEL + 'ms');
      void pkt.offsetWidth; // restart the animation
      pkt.classList.add('fire');
    }

    function resetFlow(flow){
      flow.querySelectorAll('.stream-entry').forEach(function(row){
        row.classList.remove('in');
        row.style.animationDelay = '';
      });
      flow.querySelectorAll('.pkt').forEach(function(pkt){
        pkt.classList.remove('fire');
      });
    }

    // Walk the stream log in order, firing the matching pipe packet and
    // revealing each entry as its packet lands, so the two stay in sync.
    function playSequence(flow, mode){
      var token = ++seqToken;
      clearSeq();
      resetFlow(flow);

      if (reduce){
        flow.querySelectorAll('.stream-entry').forEach(function(row){ row.classList.add('in'); });
        return;
      }

      var log = flow.querySelector('.stream-log');
      var entries = Array.prototype.slice.call(flow.querySelectorAll('.stream-entry'));
      var sendPkts = Array.prototype.slice.call(flow.querySelectorAll('.lane.send .pkt'));
      var recvPkts = Array.prototype.slice.call(flow.querySelectorAll('.lane.recv .pkt'));
      var sendI = 0, recvI = 0;
      var t = 500;

      function reveal(entry){
        entry.classList.add('in');
        if (log) log.scrollTop = log.scrollHeight;
      }

      entries.forEach(function(entry){
        var isSent = entry.classList.contains('sent');
        var isRecv = entry.classList.contains('recv');
        var start = t;

        if (isSent){
          var sp = sendPkts.length ? sendPkts[sendI % sendPkts.length] : null;
          sendI++;
          at(start, token, function(){ firePkt(sp); });
          at(start + TRAVEL * 0.82, token, function(){ reveal(entry); });
          t += TRAVEL + GAP;
        } else if (isRecv){
          var rp = recvPkts.length ? recvPkts[recvI % recvPkts.length] : null;
          recvI++;
          at(start, token, function(){ firePkt(rp); });
          at(start + TRAVEL * 0.92, token, function(){ reveal(entry); });
          t += TRAVEL + GAP;
        } else {
          // Non-message events (e.g. "Stream opened") just appear.
          at(start, token, function(){ reveal(entry); });
          t += 650;
        }
      });

      if (!reduce){
        advanceTimer = setTimeout(function(){
          if (_cancelled || token !== seqToken) return;
          var i = modes.indexOf(mode);
          switchMode(modes[(i + 1) % modes.length]);
        }, t + HOLD);
        _timers.push(advanceTimer);
      }
    }

    function switchMode(mode){
      current = mode;
      tabs.forEach(function(t){
        t.classList.toggle('on', t.getAttribute('data-mode') === mode);
      });
      flows.forEach(function(f){
        var on = f.getAttribute('data-flow') === mode;
        f.classList.toggle('active', on);
        if (on) playSequence(f, mode);
      });
    }

    tabs.forEach(function(tab){
      function onTabClick(){
        switchMode(tab.getAttribute('data-mode'));
      }
      tab.addEventListener('click', onTabClick);
      grpcTabCleanups.push(function(){
        tab.removeEventListener('click', onTabClick);
      });
    });

    switchMode('unary');

    grpcTabCleanups.push(clearSeq);
  }

  /* ---- Animation 4: MCP discover → run ---- */
  function runMcpAnim(){
    var feed = document.getElementById('mcpChatFeed');
    var msg1 = document.getElementById('mcpMsg1');
    var tool1 = document.getElementById('mcpTool1');
    var result1 = document.getElementById('mcpResult1');
    var msg2 = document.getElementById('mcpMsg2');
    var tool2 = document.getElementById('mcpTool2');
    var runResult = document.getElementById('mcpRunResult');
    var bridge = document.getElementById('mcpBridge');
    var targetRow = document.getElementById('mcpTargetRow');
    var caption = document.getElementById('mcpCaption');
    if (!feed) return;

    var msg1Text = 'List my local collections.';
    var msg2Segments = [
      { text: 'Run ' },
      { text: 'Get User (Decoded Response)', strong: true },
      { text: ' from ' },
      { text: 'Sample Collection', strong: true },
      { text: '.' }
    ];
    var toolSteps = [tool1, result1, tool2, runResult];

    function setCap(t){ if (caption) caption.textContent = t; }
    function scrollFeed(){
      if (feed) feed.scrollTop = feed.scrollHeight;
    }
    function typingDelay(ch, prev){
      if (ch === ' ') return 34;
      if (prev === '.' || prev === '?') return 220;
      if (prev === ',') return 140;
      return 38 + Math.floor(Math.random() * 22);
    }
    function clearUserMsg(el){
      if (!el) return;
      el.classList.remove('in', 'typing');
      el.textContent = '';
      el.innerHTML = '';
    }
    function fillUserMsg1(){
      if (!msg1) return;
      msg1.textContent = msg1Text;
      msg1.classList.add('in');
    }
    function fillUserMsg2(){
      if (!msg2) return;
      msg2.innerHTML = msg2Segments.map(function(seg){
        return seg.strong ? '<strong>' + seg.text + '</strong>' : seg.text;
      }).join('');
      msg2.classList.add('in');
    }
    async function typePlain(el, text){
      if (!el) return;
      clearUserMsg(el);
      el.classList.add('in', 'typing');
      scrollFeed();
      for (var i = 0; i < text.length; i++){
        el.textContent = text.slice(0, i + 1);
        scrollFeed();
        await wait(typingDelay(text[i], i > 0 ? text[i - 1] : ''));
      }
      el.classList.remove('typing');
      await wait(280);
    }
    async function typeSegments(el, segments){
      if (!el) return;
      clearUserMsg(el);
      el.classList.add('in', 'typing');
      scrollFeed();
      for (var si = 0; si < segments.length; si++){
        var seg = segments[si];
        var node;
        if (seg.strong){
          node = document.createElement('strong');
          el.appendChild(node);
        } else {
          node = document.createTextNode('');
          el.appendChild(node);
        }
        for (var i = 0; i < seg.text.length; i++){
          var partial = seg.text.slice(0, i + 1);
          if (seg.strong) node.textContent = partial;
          else node.textContent = partial;
          scrollFeed();
          var prev = i > 0 ? seg.text[i - 1] : (si > 0 ? segments[si - 1].text.slice(-1) : '');
          await wait(typingDelay(seg.text[i], prev));
        }
      }
      el.classList.remove('typing');
      await wait(320);
    }
    function reset(){
      clearUserMsg(msg1);
      clearUserMsg(msg2);
      toolSteps.forEach(function(el){ if (el) el.classList.remove('in'); });
      if (bridge) bridge.classList.remove('active');
      if (targetRow) targetRow.classList.remove('active');
      setCap('No API key. Stdio MCP reads your local workspace');
    }
    function show(el){ if (el) el.classList.add('in'); scrollFeed(); }

    async function loop(){
      if (reduce){
        fillUserMsg1();
        fillUserMsg2();
        toolSteps.forEach(function(el){ if (el) el.classList.add('in'); });
        if (bridge) bridge.classList.add('active');
        if (targetRow) targetRow.classList.add('active');
        setCap('Agent lists collections, runs a saved request, same env as desktop');
        return;
      }
      reset();
      await wait(900);
      setCap('User prompts in the terminal');
      await typePlain(msg1, msg1Text);
      show(tool1);
      setCap('MCP tool: owlpost_list_collections');
      await wait(900);
      show(result1);
      setCap('Agent reads collections from local disk');
      await wait(1200);
      setCap('User picks a saved request by display name');
      await typeSegments(msg2, msg2Segments);
      show(tool2);
      if (bridge) bridge.classList.add('active');
      setCap('Env bridge resolves {{baseUrl}} from active desktop environment');
      await wait(1000);
      if (targetRow) targetRow.classList.add('active');
      await wait(700);
      show(runResult);
      setCap('Same request, same variables. Decoded JSON in terminal');
      await wait(3800);
      loop();
    }
    loop();
  }

  runProtoAnim();
  initGrpcDemo();
  runMcpAnim();
  return function cleanup(){
    _cancelled = true;
    _timers.forEach(function(id){ clearTimeout(id); });
    if (grpcInterval) clearInterval(grpcInterval);
    grpcTabCleanups.forEach(function(fn){ fn(); });
    grpcTabCleanups = [];
  };
}
