package httpapi

import (
	"html/template"
	"net/http"

	"github.com/gin-gonic/gin"
)

var desktopSuccessTemplate = template.Must(template.New("desktop-success").Parse(`
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="X-UA-Compatible" content="IE=edge" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>{{.AppName}} – Login Successful</title>
    <style>
      :root {
        color-scheme: dark;
        font-family: "Inter", "SF Pro Display", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        --bg: #111418;
        --card: #161b22;
        --border: #2a3139;
        --accent: #1596f6;
        --accent-hover: #1286db;
        --fg: #e6edf3;
        --muted: #aab4bf;
        --success: #6fe3a6;
      }
      body {
        margin: 0;
        min-height: 100vh;
        background: radial-gradient(ellipse at top, rgba(21,150,246,.08), transparent 50%), var(--bg);
        color: var(--fg);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 32px 16px;
      }
      .card {
        width: min(520px, 100%);
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 16px;
        padding: 32px;
        text-align: center;
        box-shadow: 0 8px 24px rgba(0,0,0,0.65);
      }
      h1 {
        margin: 0;
        font-size: 1.85rem;
        letter-spacing: -0.02em;
        color: var(--fg);
      }
      p {
        color: var(--muted);
        line-height: 1.5;
        margin: 12px 0 0;
        font-size: 1rem;
      }
      .actions {
        margin-top: 28px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      button, a.cta {
        border: none;
        border-radius: 8px;
        padding: 14px 24px;
        font-size: 1rem;
        font-weight: 600;
        cursor: pointer;
        color: white;
        background: var(--accent);
        box-shadow: 0 4px 12px rgba(21,150,246,0.3);
        text-decoration: none;
        transition: background 120ms ease, transform 120ms ease, box-shadow 120ms ease;
      }
      button:hover, a.cta:hover {
        background: var(--accent-hover);
        transform: translateY(-1px);
        box-shadow: 0 6px 16px rgba(21,150,246,0.4);
      }
      .hint {
        font-size: 0.95rem;
        color: var(--muted);
      }
      .badge {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 6px 12px;
        border-radius: 999px;
        font-size: 0.85rem;
        background: rgba(111,227,166,0.15);
        color: var(--success);
        margin-bottom: 18px;
      }
    </style>
  </head>
  <body>
    <div class="card" data-deep-link="{{.DeepLink}}">
      <div class="badge">Signed in successfully</div>
      <h1>Welcome back{{if .UserName}}, {{.UserName}}{{end}}!</h1>
      <p>We’re opening {{.AppName}} on your desktop. If nothing happens within a few seconds, click the button below to launch it manually.</p>
      {{if not .HasSession}}
      <p class="hint" style="margin-top:8px;">We couldn’t attach your session token automatically. Clicking the button will try again.</p>
      {{end}}
      <div class="actions">
        <button class="cta" id="dh-open-app" type="button">Open {{.AppName}}</button>
        <p class="hint">If your browser asks for permission, choose “Open {{.AppName}}”.</p>
        <p class="hint">Nothing happening? Click the button again to retry.</p>
      </div>
    </div>
    <script>
      (function () {
        const card = document.querySelector('[data-deep-link]');
        const button = document.getElementById('dh-open-app');
        if (!card || !button) return;
        const url = card.getAttribute('data-deep-link');
        const launch = (useDirectNavigation: boolean) => {
          try {
            if (useDirectNavigation) {
              window.location.href = url;
              return;
            }
            const iframe = document.createElement('iframe');
            iframe.style.display = 'none';
            iframe.src = url;
            document.body.appendChild(iframe);
            setTimeout(() => iframe.remove(), 4000);
          } catch (_) {}
        };
        button.addEventListener('click', () => launch(true));
        window.addEventListener('DOMContentLoaded', () => {
          setTimeout(() => launch(false), 800);
        }, { once: true });
      })();
    </script>
  </body>
</html>
`))

type desktopSuccessViewData struct {
	AppName    string
	UserName   string
	DeepLink   string
	HasSession bool
}

func (api *API) renderDesktopSuccessPage(c *gin.Context, data desktopSuccessViewData) {
	c.Writer.Header().Set("Content-Type", "text/html; charset=utf-8")
	c.Writer.WriteHeader(http.StatusOK)
	if err := desktopSuccessTemplate.Execute(c.Writer, data); err != nil {
		api.logger.Error().Err(err).Msg("failed to render desktop success page")
		http.Error(c.Writer, "login complete – you can close this tab.", http.StatusInternalServerError)
	}
}
