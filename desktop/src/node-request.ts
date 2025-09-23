import { ipcMain, BrowserWindow } from "electron";

type NodeReq = {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
};

function resolveUrl(url: string): string {
  if (url.startsWith("http://") || url.startsWith("https://")) {
    return url;
  }
  
  const viteUrl = process.env.VITE_DEV_SERVER_URL || "http://localhost:3000";
  return new URL(url, viteUrl).toString();
}

export async function handleNodeRequest(event: any, req: NodeReq) {
  const fullUrl = resolveUrl(req.url);
  console.log('Electron making request to:', fullUrl);
  console.log('Request headers:', req.headers);
  
  // Use the renderer process's fetch API which has access to cookies
  try {
    const result = await event.sender.executeJavaScript(`
      fetch('${fullUrl}', {
        method: '${req.method}',
        headers: ${JSON.stringify(req.headers || {})},
        body: ${req.body ? JSON.stringify(req.body) : 'undefined'},
        credentials: 'include'
      }).then(async res => ({
        status: res.status,
        headers: Object.fromEntries(res.headers.entries()),
        body: await res.text()
      }))
    `);
    
    console.log('Response status:', result.status);
    console.log('Response headers:', result.headers);
    
    return result;
  } catch (error) {
    console.error('Fetch error:', error);
    throw error;
  }
}