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
        --bg: #0a0a0f;
        --card: #14141f;
        --accent: #7c5dff;
        --muted: #9ca3af;
      }
      body {
        margin: 0;
        min-height: 100vh;
        background: radial-gradient(circle at top, rgba(124,93,255,.2), transparent 60%), var(--bg);
        color: white;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 32px 16px;
      }
      .card {
        width: min(520px, 100%);
        background: var(--card);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 20px;
        padding: 32px;
        text-align: center;
        box-shadow: 0 25px 80px rgba(0,0,0,0.45);
      }
      h1 {
        margin: 0;
        font-size: 1.85rem;
        letter-spacing: -0.02em;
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
        border-radius: 999px;
        padding: 14px 24px;
        font-size: 1rem;
        font-weight: 600;
        cursor: pointer;
        color: white;
        background: linear-gradient(135deg, #8b5cf6, #6366f1);
        box-shadow: 0 18px 35px rgba(99,102,241,0.4);
        text-decoration: none;
        transition: transform 120ms ease, box-shadow 120ms ease;
      }
      button:hover, a.cta:hover {
        transform: translateY(-1px);
        box-shadow: 0 20px 40px rgba(99,102,241,0.45);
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
        background: rgba(124,93,255,0.15);
        color: #c3b6ff;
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
        const launch = () => {
          try {
            const iframe = document.createElement('iframe');
            iframe.style.display = 'none';
            iframe.src = url;
            document.body.appendChild(iframe);
            setTimeout(() => iframe.remove(), 4000);
          } catch (_) {}
        };
        button.addEventListener('click', launch);
        window.addEventListener('DOMContentLoaded', () => {
          setTimeout(launch, 800);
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
