// @ts-nocheck
/* eslint-disable */
/** Collections → proto → gRPC sidebar discovery loop (from redesign mockup). */
export function initCollectionsProtoAnimation(): () => void {
  var _cancelled = false;
  var _timers: any[] = [];
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function wait(ms){ return new Promise(function(r){ var id = setTimeout(function(){ if (!_cancelled) r(undefined); }, ms); _timers.push(id); }); }

  function grpcIconHtml(mode){
    var map = { unary:'ico-unary', server:'ico-server', client:'ico-client', bidi:'ico-bidi' };
    var cls = { unary:'mode-unary', server:'mode-server', client:'mode-client', bidi:'mode-bidi' };
    return '<span class="method-type-icon ' + cls[mode] + '"><svg class="rpc-icon" aria-hidden="true"><use href="#' + map[mode] + '"/></svg></span>';
  }

  function buildGrpcRow(name, mode, isLast){
    return '<div class="sidebar-row rpc-row">' +
      '<div class="tree-gutter"><div class="tree-v' + (isLast ? ' last' : '') + '"></div><div class="tree-h"></div></div>' +
      '<div class="row-body">' +
        '<div class="row-main">' +
          '<span class="method-pill pill-grpc">gRPC</span>' +
          '<span class="row-name">' + name + '</span>' +
        '</div>' +
        grpcIconHtml(mode) +
      '</div></div>';
  }

  function buildHttpRow(method, name, isLast){
    var pillClass = method === 'GET' ? 'pill-get' : method === 'PUT' ? 'pill-put' : 'pill-post';
    return '<div class="sidebar-row http-row">' +
      '<div class="tree-gutter"><div class="tree-v' + (isLast ? ' last' : '') + '"></div><div class="tree-h"></div></div>' +
      '<div class="row-body">' +
        '<div class="row-main">' +
          '<span class="method-pill ' + pillClass + '">' + method + '</span>' +
          '<span class="row-name">' + name + '</span>' +
        '</div>' +
      '</div></div>';
  }

  function markLastTreeLine(container){
    var rows = container.querySelectorAll('.sidebar-row .tree-v');
    rows.forEach(function(v, i){ v.classList.toggle('last', i === rows.length - 1); });
  }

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

  /* ---- Animation 1: collection → proto → gRPC requests ---- */
  function runCollAnim(){
    var plus = document.getElementById('collPlus');
    var modal = document.getElementById('collModal');
    var input = document.getElementById('collNameInput');
    var createBtn = document.getElementById('collCreateBtn');
    var newColl = document.getElementById('newColl');
    var newChildren = document.getElementById('newChildren');
    var emptyHint = document.getElementById('collEmptyHint');
    var newCount = document.getElementById('newCount');
    var caption = document.getElementById('collCaption');
    var empty = document.getElementById('collEmpty');
    var protoWs = document.getElementById('collProtoWs');
    var protoDrop = document.getElementById('collProtoDrop');
    var protoFile = document.getElementById('collProtoFile');
    var protoStatus = document.getElementById('collProtoStatus');
    var collMain = document.getElementById('collMain');
    var collProtoPicker = document.getElementById('collProtoPicker');
    var collProtoPickerPay = document.getElementById('collProtoPickerPay');
    var diskProto = document.getElementById('diskProto');
    var diskFile = document.getElementById('diskFile');
    var collList = document.getElementById('collList');
    var cursor = makeCursor(collMain, 'collCursor', 'collClickRing');
    if (!plus) return;

    async function scrollCollListToEl(el, opts){
      if (!collList || !el) return;
      opts = opts || {};
      var pad = opts.pad != null ? opts.pad : 16;
      await new Promise(function(r){ requestAnimationFrame(function(){ requestAnimationFrame(r); }); });
      var cRect = collList.getBoundingClientRect();
      var eRect = el.getBoundingClientRect();
      var relTop = eRect.top - cRect.top + collList.scrollTop;
      var relBottom = relTop + eRect.height;
      var viewTop = collList.scrollTop;
      var viewBottom = viewTop + collList.clientHeight;
      var targetTop;
      if (opts.align === 'end' || opts.align === 'bottom'){
        targetTop = relBottom - collList.clientHeight + pad;
      } else if (relTop < viewTop + pad){
        targetTop = relTop - pad;
      } else if (relBottom > viewBottom - pad){
        targetTop = relBottom - collList.clientHeight + pad;
      } else {
        return;
      }
      var maxTop = Math.max(0, collList.scrollHeight - collList.clientHeight);
      targetTop = Math.max(0, Math.min(targetTop, maxTop));
      if (Math.abs(targetTop - viewTop) < 2) return;
      var behavior = reduce ? 'auto' : 'smooth';
      collList.scrollTo({ top: targetTop, behavior: behavior });
      await wait(behavior === 'smooth' ? 350 : 60);
    }

    var name = 'Payments API';
    var rpcs = [
      { name: 'CreateUser', mode: 'unary' },
      { name: 'GetUser', mode: 'unary' },
      { name: 'StreamUsers', mode: 'server' },
      { name: 'BatchCreateUsers', mode: 'client' },
      { name: 'WatchUser', mode: 'bidi' }
    ];
    var httpAfter = [
      { method: 'POST', name: 'Create User (All Types)' },
      { method: 'GET', name: 'Get User (Decoded Response)' },
      { method: 'PUT', name: 'Update User (Oneof)' },
      { method: 'POST', name: 'List Users (Repeated + Map)' }
    ];

    function setCap(t){ if (caption) caption.textContent = t; }

    function resetCollProtoImport(){
      if (collProtoPicker) collProtoPicker.classList.remove('in');
      if (collProtoPickerPay) collProtoPickerPay.classList.remove('hover','selected');
    }
    async function selectCollProtoFile(){
      if (reduce){ if (protoFile) protoFile.classList.add('in'); return; }
      if (!cursor || !protoDrop){
        if (protoFile) protoFile.classList.add('in');
        return;
      }
      cursor.show();
      cursor.moveTo(protoDrop);
      await wait(450);
      await cursor.click();
      protoDrop.classList.add('active');
      if (collProtoPicker) collProtoPicker.classList.add('in');
      await wait(520);
      var row = collProtoPickerPay;
      if (row){
        cursor.moveTo(row, 48, 14);
        await wait(420);
        row.classList.add('hover');
        await cursor.click();
        row.classList.add('selected');
        await wait(320);
        row.classList.remove('hover');
      }
      if (collProtoPicker) collProtoPicker.classList.remove('in');
      protoDrop.classList.remove('active');
      if (protoFile) protoFile.classList.add('in');
      cursor.hide();
    }

    function reset(){
      if (cursor) cursor.hide();
      resetCollProtoImport();
      plus.classList.remove('pulse');
      modal.classList.remove('in');
      input.value = ''; input.classList.remove('typing');
      createBtn.classList.remove('glow');
      newColl.style.display = 'none';
      newChildren.querySelectorAll('.sidebar-row,.sidebar-divider').forEach(function(r){ r.remove(); });
      if (emptyHint) emptyHint.style.display = '';
      newCount.textContent = '0';
      if (empty) { empty.style.display = ''; empty.textContent = 'Create a collection, then register a .proto'; }
      if (protoWs) protoWs.classList.remove('show');
      if (protoDrop) protoDrop.classList.remove('active');
      if (protoFile) protoFile.classList.remove('in');
      if (protoStatus){ protoStatus.textContent = 'parsing…'; protoStatus.className = 'status parsing'; }
      if (diskProto) diskProto.classList.remove('in');
      if (diskFile) diskFile.classList.remove('in');
      if (collList) collList.scrollTop = 0;
      setCap('Guest mode: sample collection on disk');
    }

    async function loop(){
      if (reduce){ setCap('Create collection → add .proto → gRPC requests appear'); return; }
      reset();
      await wait(1600);
      plus.classList.add('pulse');
      setCap('Click + to create a collection');
      await wait(1100);
      modal.classList.add('in');
      input.classList.add('typing');
      setCap('Name your collection');
      for (var i = 0; i <= name.length; i++){ input.value = name.slice(0, i); await wait(65); }
      await wait(350);
      createBtn.classList.add('glow');
      setCap('Collection saved. Empty until you add a .proto');
      await wait(800);
      modal.classList.remove('in');
      newColl.style.display = '';
      await scrollCollListToEl(newColl, { pad: 12 });
      if (empty) empty.style.display = 'none';
      if (protoWs) protoWs.classList.add('show');
      setCap('Browse for payments_service.proto');
      await wait(900);
      await selectCollProtoFile();
      setCap('Parsing proto. Resolving imports…');
      await wait(1100);
      if (protoStatus){ protoStatus.textContent = 'compiled'; protoStatus.className = 'status ok'; }
      if (diskProto) diskProto.classList.add('in');
      setCap('RPC methods discovered. Creating gRPC requests…');
      await wait(600);
      if (emptyHint) emptyHint.style.display = 'none';
      for (var j = 0; j < rpcs.length; j++){
        var row = document.createElement('div');
        row.innerHTML = buildGrpcRow(rpcs[j].name, rpcs[j].mode, false);
        var el = row.firstElementChild;
        newChildren.appendChild(el);
        requestAnimationFrame(function(r){ return function(){ r.classList.add('in'); }; }(el));
        newCount.textContent = String(j + 1);
        await scrollCollListToEl(el, { pad: 20, align: 'end' });
        await wait(380);
      }
      for (var h = 0; h < httpAfter.length; h++){
        var httpRow = document.createElement('div');
        httpRow.innerHTML = buildHttpRow(httpAfter[h].method, httpAfter[h].name, h === httpAfter.length - 1);
        var httpEl = httpRow.firstElementChild;
        newChildren.appendChild(httpEl);
        requestAnimationFrame(function(r){ return function(){ r.classList.add('in'); }; }(httpEl));
        await scrollCollListToEl(httpEl, { pad: 20, align: 'end' });
        await wait(280);
      }
      markLastTreeLine(newChildren);
      newCount.textContent = String(rpcs.length + httpAfter.length);
      await wait(500);
      var rows = newChildren.querySelectorAll('.sidebar-row');
      var postRow = newChildren.querySelector('.http-row');
      if (postRow) postRow.classList.add('active');
      else if (rows[0]) rows[0].classList.add('active');
      if (diskFile) diskFile.classList.add('in');
      setCap('gRPC from proto + manual HTTP requests, same sidebar as the app');
      await wait(3200);
      if (postRow) postRow.classList.remove('active');
      else if (rows[0]) rows[0].classList.remove('active');
      loop();
    }
    loop();
  }


  runCollAnim();
  return function cleanup(){
    _cancelled = true;
    _timers.forEach(function(id){ clearTimeout(id); });
  };
}
