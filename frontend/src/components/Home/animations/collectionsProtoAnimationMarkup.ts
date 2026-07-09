/* Collections proto discovery animation — app window markup from redesign mockup. */
export const collectionsProtoAnimationMarkup = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
  <defs>
    <symbol id="ico-unary" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></symbol>
    <symbol id="ico-server" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 17H9"/><path d="M16 17h-2"/><path d="m16 3 4 4-4 4"/><path d="M20 17h-1.5"/><path d="M20 7H4"/><path d="M6 17H4"/><path d="m8 21-4-4 4-4"/></symbol>
    <symbol id="ico-client" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 7H9"/><path d="m16 3 4 4-4 4"/><path d="M16 7h-2"/><path d="M20 7h-1.5"/><path d="M4 17h16"/><path d="M6 7H4"/><path d="m8 21-4-4 4-4"/></symbol>
    <symbol id="ico-bidi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M 11 17 L 9 17"/><path d="M 16 17 L 14 17"/><path d="M 20 17 L 18.5 17"/><path d="M 6 17 L 4 17"/><path d="M11 7H9"/><path d="m16 3 4 4-4 4"/><path d="M16 7h-2"/><path d="M20 7h-1.5"/><path d="M6 7H4"/><path d="m8 21-4-4 4-4"/></symbol>
  </defs>
</svg>
<div class="anim-glow anim-glow--wide">
<div class="app-window" id="collAnim" aria-label="Animated demo: creating a collection and discovering gRPC methods">
  <div class="win-bar">
    <span class="lights"><i></i><i></i><i></i></span>
    <span class="title">Owlpost · collections</span>
  </div>
  <div class="coll-layout">
    <aside class="coll-sidebar">
      <div class="coll-toolbar">
        <span>Collections</span>
        <button class="plus" id="collPlus" type="button" aria-label="New collection">+</button>
      </div>
      <div class="coll-list" id="collList">
        <div class="coll-item" id="sampleColl">
          <div class="coll-header coll-header-first">
            <span class="coll-chev" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></span>
            <svg class="coll-folder" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>
            <span class="coll-name">Sample Collection</span>
            <span class="badge-sample">Sample</span>
            <span class="count" id="sampleCount">9</span>
          </div>
        </div>
        <div class="coll-item" id="newColl" style="display:none">
          <div class="coll-header active" id="newCollHeader">
            <span class="coll-chev" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></span>
            <svg class="coll-folder" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>
            <span class="coll-name">Payments API</span>
            <span class="count" id="newCount">0</span>
          </div>
          <div class="coll-children" id="newChildren">
            <div class="empty-wrap" id="collEmptyHint">
              <div class="tree-gutter"><div class="tree-v last-short"></div><div class="tree-h"></div></div>
              <div class="coll-empty-box">
                <span class="empty-title">No requests yet</span>
                <span class="empty-cta">+ Add request</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </aside>
    <div class="coll-main" id="collMain">
      <p class="coll-empty" id="collEmpty">Create a collection, then register a .proto</p>
      <div class="coll-modal" id="collModal">
        <div class="modal-box">
          <div class="modal-head">Create New Collection</div>
          <div class="modal-body">
            <label for="collNameInput">Collection Name *</label>
            <input class="modal-input" id="collNameInput" type="text" readonly value="">
            <div class="modal-actions">
              <button class="modal-btn" type="button">Cancel</button>
              <button class="modal-btn primary" id="collCreateBtn" type="button">Create Collection</button>
            </div>
          </div>
        </div>
      </div>
      <div class="coll-proto-ws" id="collProtoWs">
        <p class="ws-title">Register protobuf for Payments API</p>
        <div class="drop-zone" id="collProtoDrop">
          <div class="icon">⬆</div>
          Drop <strong>payments_service.proto</strong><br>
          <span class="drop-hint">or click to browse</span>
        </div>
        <div class="proto-file-row" id="collProtoFile">
          <span>📄</span><span>payments_service.proto</span>
          <span class="status parsing" id="collProtoStatus">parsing…</span>
        </div>
      </div>
      <p class="step-caption" id="collCaption">Guest mode: sample collection on disk</p>
      <div class="proto-picker" id="collProtoPicker" aria-hidden="true">
        <div class="proto-picker-head">Open protobuf file</div>
        <div class="proto-picker-list">
          <div class="proto-picker-row"><span aria-hidden="true">📄</span> user_service.proto</div>
          <div class="proto-picker-row" id="collProtoPickerPay"><span aria-hidden="true">📄</span> payments_service.proto<span class="tick">✓</span></div>
          <div class="proto-picker-row"><span aria-hidden="true">📄</span> common.proto</div>
        </div>
      </div>
      <div class="demo-cursor" id="collCursor" aria-hidden="true"><svg width="20" height="24" viewBox="0 0 20 24"><path d="M4 2l1 18 4-5 4 8 2-1-4-8 6-1z" fill="#fff" stroke="#0a0a0b" stroke-width="1.2" stroke-linejoin="round"/></svg></div>
      <div class="click-ring" id="collClickRing" aria-hidden="true"></div>
    </div>
  </div>
</div>
</div>
`;
