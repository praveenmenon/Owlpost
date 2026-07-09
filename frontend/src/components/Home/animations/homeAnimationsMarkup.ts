/* Markup for the four animated demo modules, copied verbatim from the redesign
   mockup (docs/website-redesign-mockups/owlpost-home.html). Injected via
   dangerouslySetInnerHTML and driven by initHomeAnimations(). */
export const homeAnimationsMarkup = `<!-- gRPC discovery -->
<svg width="0" height="0" style="position:absolute" aria-hidden="true">
  <defs>
    <symbol id="ico-unary" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></symbol>
    <symbol id="ico-server" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 17H9"/><path d="M16 17h-2"/><path d="m16 3 4 4-4 4"/><path d="M20 17h-1.5"/><path d="M20 7H4"/><path d="M6 17H4"/><path d="m8 21-4-4 4-4"/></symbol>
    <symbol id="ico-client" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 7H9"/><path d="m16 3 4 4-4 4"/><path d="M16 7h-2"/><path d="M20 7h-1.5"/><path d="M4 17h16"/><path d="M6 7H4"/><path d="m8 21-4-4 4-4"/></symbol>
    <symbol id="ico-bidi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M 11 17 L 9 17"/><path d="M 16 17 L 14 17"/><path d="M 20 17 L 18.5 17"/><path d="M 6 17 L 4 17"/><path d="M11 7H9"/><path d="m16 3 4 4-4 4"/><path d="M16 7h-2"/><path d="M20 7h-1.5"/><path d="M6 7H4"/><path d="m8 21-4-4 4-4"/></symbol>
  </defs>
</svg>
<section class="module module--alt" id="anim-proto">
  <div class="wrap">
    <div class="module-head">
      <h2>Protobuf types, recognized field by field.</h2>
      <p class="module-desc">When a proto compiles, the editor builds a schema-aware body: enums, nested messages, repeated fields, maps, booleans, timestamps, and oneofs, each labeled as it's parsed.</p>
      <p class="module-more"><a href="/features">More details →</a></p>
    </div>

    <div class="anim-glow anim-glow--wide">
    <div class="app-window" id="protoAnim" aria-label="Animated demo: proto registration and oneof body editor">
      <div class="win-bar">
        <span class="lights"><i></i><i></i><i></i></span>
        <span class="title">Schema-aware body editor</span>
      </div>
      <div class="proto-stage" id="protoStage">
      <div class="proto-layout">
        <div class="proto-registry">
          <div class="proto-scope">
            <button class="on" type="button">Collection</button>
            <button type="button">Global</button>
          </div>
          <div class="drop-zone" id="protoDrop">
            <div class="icon">⬆</div>
            Drop <strong>demo.proto</strong><br>
            <span class="drop-hint">or click to browse</span>
          </div>
          <div class="proto-file-row" id="protoFile">
            <span>📄</span><span>demo.proto</span>
            <span class="status parsing" id="protoStatus">parsing…</span>
          </div>
          <div class="proto-discover" id="protoDiscover">
            <div class="svc">demo.v1.UserService</div>
            <div class="method"><span class="mbadge b-unary">unary</span> CreateUser</div>
            <div class="method"><span class="mbadge b-ss">server</span> ListUsers</div>
            <div class="discover-label">Request types</div>
            <div class="request-type" id="protoRequestCreate">
              <span class="req-fqn">demo.v1.CreateUserRequest</span>
              <span class="req-meta">CreateUser · unary</span>
            </div>
          </div>
          <div class="type-scan" id="typeScan">
            <span class="label">Types recognized from proto</span>
            <span class="type-chip enum" data-type="enum">enum</span>
            <span class="type-chip oneof" data-type="oneof">oneof</span>
            <span class="type-chip nested" data-type="nested">nested message</span>
            <span class="type-chip repeated" data-type="repeated">repeated</span>
            <span class="type-chip map" data-type="map">map</span>
            <span class="type-chip bool" data-type="bool">bool</span>
            <span class="type-chip wkt" data-type="wkt">timestamp</span>
          </div>
        </div>
        <div class="body-panel">
          <div class="body-toolbar">
            <span>Request body</span>
            <span class="fqn empty" id="bodyFqn">—</span>
          </div>
          <div class="body-body-area">
          <div class="body-empty" id="bodyEmpty">Select a request type to load the schema-aware body</div>
          <div class="body-editor" id="bodyEditor">
            <div class="body-line" data-reveal="0" data-type=""><span class="body-gutter">1</span><div class="body-content"><span class="j-brace">{</span> <span style="color:var(--faint);font-size:.64rem">demo.v1.CreateUserRequest</span></div></div>
            <div class="body-line indent-1" data-reveal="1" data-type="nested"><span class="body-gutter">2</span><div class="body-content"><span class="j-key">"user"</span><span class="j-brace">:</span> <span class="j-brace">{'}</span><span class="type-tag nested">message UserProfile</span></div></div>
            <div class="body-line indent-2" data-reveal="2" data-type=""><span class="body-gutter">3</span><div class="body-content"><span class="j-key">"email"</span><span class="j-brace">:</span> <span class="j-str">"dev@owlpost.app"</span><span class="type-tag string">string</span></div></div>
            <div class="body-line indent-2" data-reveal="3" data-type="enum"><span class="body-gutter">4</span><div class="body-content"><span class="j-key">"status"</span><span class="j-brace">:</span> <span class="enum-field-wrap"><span class="enum-pill interactive" id="enumPill"><span id="enumPillText">USER_STATUS_ACTIVE</span><span class="pill-caret">▾</span></span><div class="field-menu enum-menu" id="enumMenu" aria-hidden="true">
                <div class="opt" data-val="USER_STATUS_UNSPECIFIED"><span class="tick"></span>USER_STATUS_UNSPECIFIED</div>
                <div class="opt selected" data-val="USER_STATUS_ACTIVE"><span class="tick">✓</span>USER_STATUS_ACTIVE</div>
                <div class="opt" data-val="USER_STATUS_INACTIVE"><span class="tick"></span>USER_STATUS_INACTIVE</div>
                <div class="opt" data-val="USER_STATUS_SUSPENDED"><span class="tick"></span>USER_STATUS_SUSPENDED</div>
                <div class="opt" data-val="USER_STATUS_DELETED"><span class="tick"></span>USER_STATUS_DELETED</div>
              </div></span><span class="type-tag enum">enum UserStatus</span></div></div>
            <div class="body-line indent-2" data-reveal="4" data-type="bool"><span class="body-gutter">5</span><div class="body-content"><span class="j-key">"is_active"</span><span class="j-brace">:</span> <span class="j-bool">true</span><span class="type-tag bool">bool</span></div></div>
            <div class="body-line indent-2" data-reveal="5" data-type="nested"><span class="body-gutter">6</span><div class="body-content"><span class="j-key">"address"</span><span class="j-brace">:</span> <span class="j-brace">{'}</span><span class="type-tag nested">message Address</span></div></div>
            <div class="body-line indent-3" data-reveal="6" data-type=""><span class="body-gutter">7</span><div class="body-content"><span class="j-key">"city"</span><span class="j-brace">:</span> <span class="j-str">"Portland"</span><span class="type-tag string">string</span></div></div>
            <div class="body-line indent-2" data-reveal="7" data-type="nested"><span class="body-gutter">8</span><div class="body-content"><span class="j-brace">}</span></div></div>
            <div class="body-line indent-2" data-reveal="8" data-type="repeated"><span class="body-gutter">9</span><div class="body-content"><span class="j-key">"tags"</span><span class="j-brace">:</span> <span class="j-brace">[</span><span class="j-str">"admin"</span><span class="j-brace">,</span> <span class="j-str">"billing"</span><span class="j-brace">]</span><span class="type-tag repeated">repeated string</span></div></div>
            <div class="body-line indent-2" data-reveal="9" data-type="map"><span class="body-gutter">10</span><div class="body-content"><span class="j-key">"metadata"</span><span class="j-brace">:</span> <span class="j-brace">{'}</span><span class="j-key">"env"</span><span class="j-brace">:</span> <span class="j-str">"staging"</span><span class="j-brace">}</span><span class="type-tag map">map&lt;string,string&gt;</span></div></div>
            <div class="body-line indent-1" data-reveal="10" data-type="nested"><span class="body-gutter">11</span><div class="body-content"><span class="j-brace">}</span></div></div>
            <div class="body-line indent-1 oneof-row" data-reveal="11" data-type="oneof"><span class="body-gutter">12</span><div class="body-content"><span class="oneof-icon">⚡</span><span class="j-key">"notification_preference"</span><span class="j-brace">:</span> <span class="oneof-select" id="oneofSelect">◆ notification_email</span><span class="type-tag oneof">oneof</span></div></div>
            <div class="oneof-panel" id="oneofPanel">
              <div class="oneof-panel-head"><span>Active oneof field</span><code id="oneofActiveField">notification_email</code></div>
              <div class="oneof-branch in" id="branchEmail">
                <div class="kv-chip"><span class="kv-key">notification_email</span><span class="kv-type">string</span></div>
                <div class="body-line indent-2" data-reveal="12"><span class="body-gutter">13</span><div class="body-content"><span class="j-key">"notification_email"</span><span class="j-brace">:</span> <span class="j-str">"alerts@owlpost.app"</span></div></div>
              </div>
              <div class="oneof-branch" id="branchSms">
                <div class="kv-chip"><span class="kv-key">notification_sms</span><span class="kv-type">string</span></div>
                <div class="body-line indent-2"><span class="body-gutter">13</span><div class="body-content"><span class="j-key">"notification_sms"</span><span class="j-brace">:</span> <span class="j-str">"+1 555 0199"</span></div></div>
              </div>
              <div class="oneof-branch" id="branchPush">
                <div class="kv-chip"><span class="kv-key">notification_push_token</span><span class="kv-type">string</span></div>
                <div class="body-line indent-2"><span class="body-gutter">13</span><div class="body-content"><span class="j-key">"notification_push_token"</span><span class="j-brace">:</span> <span class="j-str">"fcm:9f2c…a1b4"</span></div></div>
              </div>
            </div>
            <div class="body-line indent-1" data-reveal="13" data-type="wkt"><span class="body-gutter">14</span><div class="body-content"><span class="j-key">"requested_at"</span><span class="j-brace">:</span> <span class="j-wkt">"2026-07-06T14:00:00Z"</span><span class="type-tag wkt">google.protobuf.Timestamp</span></div></div>
            <div class="body-line" data-reveal="14"><span class="body-gutter">15</span><div class="body-content"><span class="j-brace">}</span></div></div>
          </div>
          </div>
        </div>
      </div>
      <div class="proto-picker" id="protoPicker" aria-hidden="true">
        <div class="proto-picker-head">Open protobuf file</div>
        <div class="proto-picker-list">
          <div class="proto-picker-row"><span aria-hidden="true">📄</span> user_service.proto</div>
          <div class="proto-picker-row" id="protoPickerDemo"><span aria-hidden="true">📄</span> demo.proto<span class="tick">✓</span></div>
          <div class="proto-picker-row"><span aria-hidden="true">📄</span> common.proto</div>
        </div>
      </div>
      <div class="demo-cursor" id="demoCursor" aria-hidden="true"><svg width="20" height="24" viewBox="0 0 20 24"><path d="M4 2l1 18 4-5 4 8 2-1-4-8 6-1z" fill="#fff" stroke="#0a0a0b" stroke-width="1.2" stroke-linejoin="round"/></svg></div>
      <div class="click-ring" id="clickRing" aria-hidden="true"></div>
      <div class="oneof-menu" id="oneofMenu" aria-hidden="true">
        <div class="opt selected" data-val="notification_email"><span class="tick">✓</span>notification_email</div>
        <div class="opt" data-val="notification_sms"><span class="tick"></span>notification_sms</div>
        <div class="opt" data-val="notification_push_token"><span class="tick"></span>notification_push_token</div>
      </div>
      </div>
    </div>
    </div>
  </div>
</section>

<section class="module" id="anim-grpc">
  <div class="wrap">
    <div class="module-head">
      <h2>Unary, server, client, and bidirectional gRPC, all supported.</h2>
      <p class="module-desc">All four gRPC call shapes use the same sent/received timeline as the desktop app. Switch tabs to compare unary, server streaming, client streaming, and bidirectional flows.</p>
      <p class="module-more"><a href="/features">More details →</a></p>
    </div>

    <div class="anim-glow anim-glow--wide">
    <div class="grpc-tabs" id="grpcTabs" role="tablist">
      <button class="grpc-tab on" type="button" data-mode="unary" style="--tab-color:var(--unary)">Unary</button>
      <button class="grpc-tab" type="button" data-mode="server" style="--tab-color:var(--sstream)">Server stream</button>
      <button class="grpc-tab" type="button" data-mode="client" style="--tab-color:var(--cstream)">Client stream</button>
      <button class="grpc-tab" type="button" data-mode="bidi" style="--tab-color:var(--bidi)">Bidirectional</button>
    </div>

    <div class="grpc-demo" id="grpcDemo">
      <!-- Unary -->
      <div class="grpc-flow active" data-flow="unary" style="--send-color:var(--unary);--recv-color:var(--unary)">
        <div class="flow-header">
          <span>demo.v1.UserService/CreateUser</span>
          <span class="badge b-unary"><svg class="flow-icon"><use href="#ico-unary"/></svg>UNARY</span>
        </div>
        <div class="flow-lanes">
          <div class="flow-node"><b>CLIENT</b>you</div>
          <div class="lane-wrap">
            <div class="lane send animate" style="--dur:2.8s"><span class="lane-label">REQUEST →</span><span class="pkt"></span></div>
            <div class="lane recv animate" style="--dur:2.8s"><span class="lane-label">← RESPONSE</span><span class="pkt" style="animation-delay:.9s"></span></div>
          </div>
          <div class="flow-node"><b>SERVER</b>:50051</div>
        </div>
        <div class="stream-panel flow-feed" id="feedUnary">
          <div class="stream-panel-hd">Response <span class="chev">▾</span></div>
          <div class="stream-tabs"><span class="stream-tab on">Decoded Response</span><span class="stream-tab">Raw Proto Output</span></div>
          <div class="stream-toolbar"><span class="ico">⌕</span><span class="ico">T</span><span class="ico">📅</span><span class="stream-status">0 OK</span></div>
          <ul class="stream-log">
            <li class="stream-entry sent">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow sent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg></span>
                  <span class="stream-label">Message sent</span>
                  <span class="stream-preview">{ "email": "dev@owlpost.app", "status": "USER_STATUS_ACTIVE" }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:31:48</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
            <li class="stream-entry recv expanded">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">▾</span>
                  <span class="stream-arrow recv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7L7 17"/><path d="M17 17H7V7"/></svg></span>
                  <span class="stream-label">Message received</span>
                  <span class="stream-preview">{ "id": "user-1", "firstName": "Alice", "lastName": "Chen"… }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:31:48</span><span class="stream-copy">⧉</span></div>
              </div>
              <div class="stream-entry-body"><span class="j-key">"id"</span>: <span class="j-str">"user-1"</span>, <span class="j-key">"firstName"</span>: <span class="j-str">"Alice"</span>, <span class="j-key">"lastName"</span>: <span class="j-str">"Chen"</span>, <span class="j-key">"status"</span>: <span class="j-str">"USER_STATUS_ACTIVE"</span></div>
            </li>
          </ul>
        </div>
        <div class="flow-foot"><span>status: <span class="ok">0 OK</span></span><span>142 ms · decoded JSON</span></div>
      </div>

      <!-- Server streaming -->
      <div class="grpc-flow" data-flow="server" style="--send-color:var(--unary);--recv-color:var(--sstream)">
        <div class="flow-header">
          <span>demo.v1.UserService/StreamUsers</span>
          <span class="badge b-ss"><svg class="flow-icon"><use href="#ico-server"/></svg>SERVER</span>
        </div>
        <div class="flow-lanes">
          <div class="flow-node"><b>CLIENT</b>you</div>
          <div class="lane-wrap">
            <div class="lane send animate" style="--dur:3.2s"><span class="lane-label">REQUEST →</span><span class="pkt"></span></div>
            <div class="lane recv animate" style="--dur:3.2s"><span class="lane-label">← STREAM</span><span class="pkt"></span><span class="pkt p2"></span><span class="pkt p3"></span></div>
          </div>
          <div class="flow-node"><b>SERVER</b>:50051</div>
        </div>
        <div class="stream-panel flow-feed" id="feedServer">
          <div class="stream-panel-hd">Response <span class="chev">▾</span></div>
          <div class="stream-tabs"><span class="stream-tab on">Decoded Response</span><span class="stream-tab">Raw Proto Output</span></div>
          <div class="stream-toolbar"><span class="ico">⌕</span><span class="ico">T</span><span class="ico">📅</span><span class="stream-status">0 OK</span></div>
          <ul class="stream-log">
            <li class="stream-entry sent">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow sent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg></span>
                  <span class="stream-label">Message sent</span>
                  <span class="stream-preview">{ "page_size": 3, "status_filter": "USER_STATUS_ACTIVE" }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:32:05</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
            <li class="stream-entry recv">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow recv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7L7 17"/><path d="M17 17H7V7"/></svg></span>
                  <span class="stream-label">Message received</span>
                  <span class="stream-preview">{ "id": "user-1", "firstName": "Alice", "lastName": "Chen"… }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:32:05</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
            <li class="stream-entry recv">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow recv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7L7 17"/><path d="M17 17H7V7"/></svg></span>
                  <span class="stream-label">Message received</span>
                  <span class="stream-preview">{ "id": "user-2", "firstName": "Bob", "lastName": "Smith"… }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:32:05</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
            <li class="stream-entry recv">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow recv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7L7 17"/><path d="M17 17H7V7"/></svg></span>
                  <span class="stream-label">Message received</span>
                  <span class="stream-preview">{ "id": "user-3", "firstName": "Carol", "lastName": "Diaz"… }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:32:06</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
          </ul>
        </div>
        <div class="flow-foot"><span>status: <span class="ok">0 OK</span></span><span>3 messages · 2.4 s</span></div>
      </div>

      <!-- Client streaming -->
      <div class="grpc-flow" data-flow="client" style="--send-color:var(--cstream);--recv-color:var(--unary)">
        <div class="flow-header">
          <span>demo.v1.UserService/BatchCreateUsers</span>
          <span class="badge b-cs"><svg class="flow-icon"><use href="#ico-client"/></svg>CLIENT</span>
        </div>
        <div class="flow-lanes">
          <div class="flow-node"><b>CLIENT</b>you</div>
          <div class="lane-wrap">
            <div class="lane send animate" style="--send-color:var(--cstream);--dur:3.2s"><span class="lane-label">STREAM →</span><span class="pkt"></span><span class="pkt p2"></span><span class="pkt p3"></span></div>
            <div class="lane recv animate" style="--dur:3.2s"><span class="lane-label">← RESPONSE</span><span class="pkt" style="animation-delay:1.4s"></span></div>
          </div>
          <div class="flow-node"><b>SERVER</b>:50051</div>
        </div>
        <div class="stream-panel flow-feed" id="feedClient">
          <div class="stream-panel-hd">Response <span class="chev">▾</span></div>
          <div class="stream-tabs"><span class="stream-tab on">Decoded Response</span><span class="stream-tab">Raw Proto Output</span></div>
          <div class="stream-toolbar"><span class="ico">⌕</span><span class="ico">T</span><span class="ico">📅</span><span class="stream-status">0 OK</span></div>
          <ul class="stream-log">
            <li class="stream-entry sent">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow sent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg></span>
                  <span class="stream-label">Message sent</span>
                  <span class="stream-preview">{ "email": "alice@owlpost.app", "status": "USER_STATUS_ACTIVE" }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:33:12</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
            <li class="stream-entry sent">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow sent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg></span>
                  <span class="stream-label">Message sent</span>
                  <span class="stream-preview">{ "email": "bob@owlpost.app", "status": "USER_STATUS_ACTIVE" }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:33:12</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
            <li class="stream-entry sent">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow sent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg></span>
                  <span class="stream-label">Message sent</span>
                  <span class="stream-preview">{ "email": "carol@owlpost.app", "status": "USER_STATUS_INACTIVE" }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:33:13</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
            <li class="stream-entry recv">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow recv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7L7 17"/><path d="M17 17H7V7"/></svg></span>
                  <span class="stream-label">Message received</span>
                  <span class="stream-preview">{ "created": 3, "failed": 0, "user_ids": ["user-4"…] }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:33:13</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
          </ul>
        </div>
        <div class="flow-foot"><span>status: <span class="ok">0 OK</span></span><span>3 chunks sent · 1 response</span></div>
      </div>

      <!-- Bidirectional -->
      <div class="grpc-flow" data-flow="bidi" style="--send-color:var(--bidi);--recv-color:var(--bidi)">
        <div class="flow-header">
          <span>demo.v1.UserService/WatchUser</span>
          <span class="badge b-bidi"><svg class="flow-icon"><use href="#ico-bidi"/></svg>BIDI</span>
        </div>
        <div class="flow-lanes">
          <div class="flow-node"><b>CLIENT</b>you</div>
          <div class="lane-wrap">
            <div class="lane send animate" style="--send-color:var(--bidi);--dur:2.6s"><span class="lane-label">SEND →</span><span class="pkt"></span><span class="pkt p2"></span></div>
            <div class="lane recv animate" style="--dur:2.6s"><span class="lane-label">← RECV</span><span class="pkt"></span><span class="pkt p2"></span><span class="pkt p3"></span></div>
          </div>
          <div class="flow-node"><b>SERVER</b>:50051</div>
        </div>
        <div class="stream-panel flow-feed" id="feedBidi">
          <div class="stream-panel-hd">Response <span class="chev">▾</span></div>
          <div class="stream-tabs"><span class="stream-tab on">Decoded Response</span><span class="stream-tab">Raw Proto Output</span></div>
          <div class="stream-toolbar"><span class="ico">⌕</span><span class="ico">T</span><span class="ico">📅</span><span class="stream-status">0 OK</span></div>
          <ul class="stream-log">
            <li class="stream-entry event">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow event"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M10 8v8l5-4-5-4z"/><rect x="2" y="4" width="20" height="16" rx="2"/></svg></span>
                  <span class="stream-label">Stream opened</span>
                  <span class="stream-preview">bidi-1771802579209-3</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:34:18</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
            <li class="stream-entry sent">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow sent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg></span>
                  <span class="stream-label">Message sent</span>
                  <span class="stream-preview">{ "user_id": "watch-22", "events": ["USER_UPDATED"] }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:34:32</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
            <li class="stream-entry recv expanded">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">▾</span>
                  <span class="stream-arrow recv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7L7 17"/><path d="M17 17H7V7"/></svg></span>
                  <span class="stream-label">Message received</span>
                  <span class="stream-preview">{ "event_type": "USER_UPDATED", "user": { "id": "watch-22"… } }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:34:32</span><span class="stream-copy">⧉</span></div>
              </div>
              <div class="stream-entry-body"><span class="j-key">"event_type"</span>: <span class="j-str">"USER_UPDATED"</span>, <span class="j-key">"user"</span>: { <span class="j-key">"id"</span>: <span class="j-str">"watch-22"</span>, <span class="j-key">"email"</span>: <span class="j-str">"dev@owlpost.app"</span> }</div>
            </li>
            <li class="stream-entry sent">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow sent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg></span>
                  <span class="stream-label">Message sent</span>
                  <span class="stream-preview">{ "user_id": "watch-22", "events": ["USER_DELETED"] }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:34:41</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
            <li class="stream-entry recv">
              <div class="stream-entry-head">
                <button class="stream-entry-toggle" type="button">
                  <span class="stream-chev">›</span>
                  <span class="stream-arrow recv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7L7 17"/><path d="M17 17H7V7"/></svg></span>
                  <span class="stream-label">Message received</span>
                  <span class="stream-preview">{ "event_type": "USER_DELETED", "user_id": "watch-22" }</span>
                </button>
                <div class="stream-meta"><span class="stream-time">20:34:41</span><span class="stream-copy">⧉</span></div>
              </div>
            </li>
          </ul>
        </div>
        <div class="flow-foot"><span>status: <span class="ok">0 OK</span></span><span>trailers · grpc-status: 0</span></div>
      </div>
    </div>
    </div>
  </div>
</section>

<section class="module module--alt" id="anim-mcp">
  <div class="wrap">
    <div class="module-split">
      <div class="module-copy">
        <h2>Ask in your terminal. Run what's already on disk.</h2>
        <p class="module-desc">Cursor, Claude Desktop, and six other MCP clients call Owlpost tools against your local workspace.</p>
        <p class="module-more"><a href="/features">More details →</a></p>
        <ul class="module-points">
          <li>List collections</li>
          <li>Run saved requests</li>
          <li>Same env vars as desktop</li>
          <li>No API key</li>
        </ul>
      </div>

      <div class="mcp-deck" id="mcpAnim" aria-label="Animated demo: MCP agent discovering and running a saved request">
        <!-- App window — the Owlpost desktop app, sitting behind -->
        <div class="app-window mcp-window mcp-window--app">
          <div class="win-bar">
            <span class="lights"><i></i><i></i><i></i></span>
            <span class="title">Owlpost — local workspace</span>
          </div>
          <div class="mcp-workspace">
            <div class="mcp-ws-head">
              <span>local workspace</span>
              <span class="env-pill" id="mcpEnvPill">staging</span>
            </div>
            <div class="mcp-ws-body">
              <div class="coll-header coll-header-first active">
                <span class="coll-chev" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></span>
                <svg class="coll-folder" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>
                <span class="coll-name">Sample Collection</span>
                <span class="badge-sample">Sample</span>
                <span class="count">9</span>
              </div>
              <div class="coll-children" style="margin-left:24px;margin-top:4px">
                <div class="sidebar-row rpc-row in">
                  <div class="tree-gutter"><div class="tree-v"></div><div class="tree-h"></div></div>
                  <div class="row-body"><div class="row-main"><span class="method-pill pill-grpc">gRPC</span><span class="row-name">CreateUser</span></div><span class="method-type-icon mode-unary"><svg class="rpc-icon"><use href="#ico-unary"/></svg></span></div>
                </div>
                <div class="sidebar-row rpc-row in">
                  <div class="tree-gutter"><div class="tree-v"></div><div class="tree-h"></div></div>
                  <div class="row-body"><div class="row-main"><span class="method-pill pill-grpc">gRPC</span><span class="row-name">GetUser</span></div><span class="method-type-icon mode-unary"><svg class="rpc-icon"><use href="#ico-unary"/></svg></span></div>
                </div>
                <div class="sidebar-row http-row in" id="mcpTargetRow">
                  <div class="tree-gutter"><div class="tree-v last"></div><div class="tree-h"></div></div>
                  <div class="row-body"><div class="row-main"><span class="method-pill pill-get">GET</span><span class="row-name">Get User (Decoded Response)</span></div></div>
                </div>
              </div>
            </div>
            <div class="mcp-bridge" id="mcpBridge">
              <span class="bridge-path">mcp-bridge.json</span> → active env <strong id="mcpBridgeEnv">staging</strong><br>
              <span class="bridge-var">{{baseUrl}}</span> resolved · sidecar reads <span class="bridge-path">local collections/</span>
            </div>
          </div>
        </div>

        <!-- Terminal window — the MCP client, in front -->
        <div class="app-window mcp-window mcp-window--term">
          <div class="win-bar">
            <span class="lights"><i></i><i></i><i></i></span>
            <span class="title">Terminal — owlpost stdio MCP</span>
          </div>
          <div class="mcp-cli">
            <div class="cli-chrome">
              <div class="cli-tabs">
                <span class="cli-tab active">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
                  Terminal
                </span>
              </div>
              <span class="cli-status"><span class="dot" aria-hidden="true"></span> owlpost · stdio MCP</span>
            </div>
            <div class="cli-feed" id="mcpChatFeed">
              <div class="cli-banner">Owlpost MCP server · reading local workspace</div>
              <div class="cli-line cli-prompt" id="mcpMsg1"></div>
              <div class="cli-block cli-tool" id="mcpTool1">
                <div class="cli-tool-head">
                  <span class="cli-tool-icon" aria-hidden="true">●</span>
                  <span class="cli-tool-name">owlpost_list_collections</span>
                </div>
                <div class="cli-tool-args">{}</div>
              </div>
              <div class="cli-block" id="mcpResult1">
                <div class="cli-out">collections: Sample Collection (9), Payments API (4)</div>
              </div>
              <div class="cli-line cli-prompt" id="mcpMsg2"></div>
              <div class="cli-block cli-tool" id="mcpTool2">
                <div class="cli-tool-head">
                  <span class="cli-tool-icon" aria-hidden="true">●</span>
                  <span class="cli-tool-name">owlpost_run_saved_request</span>
                </div>
                <div class="cli-tool-args">{
  "collectionName": "Sample Collection",
  "requestName": "Get User (Decoded Response)",
  "variables": {}
}</div>
              </div>
              <div class="cli-block cli-result" id="mcpRunResult">
                <div class="cli-run-meta">ok: true · HTTP 200 · 142 ms</div>
                <div class="cli-json">{ "id": "4021", "email": "dev@owlpost.app", "status": "USER_STATUS_ACTIVE" }</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</section>
`;
