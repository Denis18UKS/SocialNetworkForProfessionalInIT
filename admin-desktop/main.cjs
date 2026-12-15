const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const API_BASE = String(process.env.SOCIALBIRD_ADMIN_API_URL || 'https://api.socialbird.ru').replace(/\/$/, '');
const CINEMA_UPLOAD_CONCURRENCY = 4;
const CINEMA_UPLOAD_RETRIES = 3;
let loginToken = '';
let desktopToken = '';
let desktopTokenExpiresAt = 0;
let cinemaWindow = null;
const pickedCinemaFiles = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const request = async (route, options = {}) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number(options.timeoutMs || 12000));
  try {
    const response = await fetch(`${API_BASE}${route}`, {
      method: options.method || 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.message || `HTTP ${response.status}`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
};

const requestBinary = async (route, body, token) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch(`${API_BASE}${route}`, {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/octet-stream',
        Authorization: `Bearer ${token}`,
      },
      body,
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.message || `HTTP ${response.status}`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
};

const requireDesktopSession = () => {
  if (!desktopToken || desktopTokenExpiresAt <= Date.now()) {
    desktopToken = '';
    desktopTokenExpiresAt = 0;
    throw new Error('Desktop-сессия истекла. Войдите заново.');
  }
  return desktopToken;
};

const mimeFromName = (name) => {
  const ext = path.extname(String(name || '')).toLowerCase();
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mkv') return 'video/x-matroska';
  if (ext === '.m4v') return 'video/x-m4v';
  if (ext === '.avi') return 'video/x-msvideo';
  return 'video/mp4';
};

const secureWindowOptions = ({ width, height, minWidth, minHeight, title }) => ({
  width,
  height,
  minWidth,
  minHeight,
  title,
  backgroundColor: '#0b1020',
  autoHideMenuBar: true,
  webPreferences: {
    preload: path.join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    devTools: !app.isPackaged,
  },
});

const hardenWindowNavigation = (win) => {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });
};

const createWindow = () => {
  const win = new BrowserWindow(secureWindowOptions({
    width: 1380,
    height: 860,
    minWidth: 1060,
    minHeight: 700,
    title: 'SocialBIRD Admin',
  }));
  hardenWindowNavigation(win);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
};

const openCinemaWindow = () => {
  requireDesktopSession();
  if (cinemaWindow && !cinemaWindow.isDestroyed()) {
    cinemaWindow.show();
    cinemaWindow.focus();
    return { opened: true, reused: true };
  }
  cinemaWindow = new BrowserWindow(secureWindowOptions({
    width: 1420,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    title: 'SocialBIRD Admin — C-Party библиотека',
  }));
  hardenWindowNavigation(cinemaWindow);
  cinemaWindow.on('closed', () => { cinemaWindow = null; });
  cinemaWindow.loadFile(path.join(__dirname, 'renderer', 'cinema.html'));
  return { opened: true, reused: false };
};

ipcMain.handle('admin:login', async (_event, credentials) => {
  loginToken = '';
  desktopToken = '';
  desktopTokenExpiresAt = 0;
  pickedCinemaFiles.clear();
  const emailOrUsername = String(credentials?.emailOrUsername || '').trim();
  const password = String(credentials?.password || '');
  if (!emailOrUsername || !password) throw new Error('Введите логин и пароль.');
  const data = await request('/login', { method: 'POST', body: { emailOrUsername, password } });
  if (data?.user?.role !== 'admin' || !data?.token) throw new Error('Этот аккаунт не имеет роли администратора.');
  loginToken = String(data.token);
  return { user: data.user };
});

ipcMain.handle('admin:request-code', async () => {
  if (!loginToken) throw new Error('Сначала войдите в admin-аккаунт.');
  return request('/admin/desktop/request-code', { method: 'POST', token: loginToken, body: {} });
});

ipcMain.handle('admin:confirm-code', async (_event, payload) => {
  if (!loginToken) throw new Error('Сначала войдите в admin-аккаунт.');
  const data = await request('/admin/desktop/confirm-code', {
    method: 'POST',
    token: loginToken,
    body: {
      challengeId: String(payload?.challengeId || ''),
      code: String(payload?.code || ''),
    },
  });
  if (!data?.token) throw new Error('Сервер не вернул desktop-сессию.');
  desktopToken = String(data.token);
  desktopTokenExpiresAt = Date.now() + Number(data.expiresInSeconds || 1800) * 1000;
  loginToken = '';
  return { admin: data.admin, expiresInSeconds: data.expiresInSeconds };
});


/* SOCIALBIRD_ADMIN_EXPORT_V2 */
ipcMain.handle('admin:export-code', () => request('/admin/exports/request-code',{method:'POST',token:requireDesktopSession(),body:{},timeoutMs:30000}));
ipcMain.handle('admin:export-start', (_e,p) => request('/admin/exports',{method:'POST',token:requireDesktopSession(),body:{kind:p?.kind,challengeId:p?.challengeId,code:p?.code,password:p?.password},timeoutMs:30000}));
ipcMain.handle('admin:export-list', () => request('/admin/exports',{token:requireDesktopSession()}));
ipcMain.handle('admin:export-delete', (_e,id) => {
  if(!/^[a-f0-9]{64}$/.test(String(id)))throw new Error('Invalid export');
  return request('/admin/exports/'+id,{method:'DELETE',token:requireDesktopSession()});
});
ipcMain.handle('admin:export-download', async (_e,id) => {
  const token=requireDesktopSession();
  if(!/^[a-f0-9]{64}$/.test(String(id)))throw new Error('Invalid export');
  const job=await request('/admin/exports/'+id,{token});
  if(job.status!=='ready')throw new Error('Архив не готов.');
  const saved=await dialog.showSaveDialog({title:'Сохранить резервную копию',defaultPath:'SocialBIRD-'+job.kind+'-'+new Date().toISOString().slice(0,10)+'.zip',filters:[{name:'AES ZIP',extensions:['zip']}]});
  if(saved.canceled||!saved.filePath)return {cancelled:true};
  const ticket=await request('/admin/exports/'+id+'/ticket',{method:'POST',token:requireDesktopSession(),body:{}});
  if(!/^\/admin\/exports\/download\/[a-f0-9]{64}$/.test(String(ticket.path)))throw new Error('Недействительная ссылка.');
  const tmp=saved.filePath+'.part-'+crypto.randomUUID();
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),6*3600000);
  try{
    const r=await fetch(API_BASE+ticket.path,{redirect:'error',signal:controller.signal});
    if(!r.ok||!r.body)throw new Error('Не удалось скачать архив: HTTP '+r.status);
    const {Readable}=require('node:stream');
    const {pipeline}=require('node:stream/promises');
    await pipeline(Readable.fromWeb(r.body),fs.createWriteStream(tmp,{flags:'wx',mode:0o600}));
    if((await fs.promises.stat(tmp)).size!==Number(job.size))throw new Error('Размер скачанного архива не совпадает.');
    await fs.promises.rename(tmp,saved.filePath);
    return {ok:true};
  }finally{clearTimeout(timer);await fs.promises.rm(tmp,{force:true}).catch(()=>{});}
});

ipcMain.handle('admin:guest-invites', () => request('/admin/desktop/guest-invites',{token:requireDesktopSession()}));
ipcMain.handle('admin:guest-create', (_e,p) => request('/admin/desktop/guest-invites',{method:'POST',token:requireDesktopSession(),body:{label:p?.label,hours:p?.hours,sessionHours:p?.sessionHours,maxUses:p?.maxUses}}));
ipcMain.handle('admin:guest-revoke-invite', (_e,id) => {if(!/^[a-f0-9-]{36}$/.test(String(id)))throw Error('Некорректная ссылка');return request('/admin/desktop/guest-invites/'+id,{method:'DELETE',token:requireDesktopSession()});});
ipcMain.handle('admin:guest-revoke-user', (_e,id) => {if(!Number.isSafeInteger(Number(id))||Number(id)<=0)throw Error('Некорректный ID');return request('/admin/desktop/guest-accounts/'+Number(id),{method:'DELETE',token:requireDesktopSession()});});
ipcMain.handle('admin:stats', () => request('/admin/desktop/stats', { token: requireDesktopSession() }));
ipcMain.handle('admin:users', async (_event, query) => {
  const users = await request(`/admin/v2/users?search=${encodeURIComponent(String(query || ''))}`, { token: requireDesktopSession() });
  const removed=await request('/admin/desktop/guest-removed',{token:requireDesktopSession()});
  const ids=new Set((removed.ids||[]).map(Number));
  return { users: (Array.isArray(users)?users:[]).filter(u=>!ids.has(Number(u.id))) };
});
ipcMain.handle('admin:audit', () => request('/admin/desktop/audit?limit=120', { token: requireDesktopSession() }));
ipcMain.handle('admin:posts', () => request('/admin/posts', { token: requireDesktopSession() }));
ipcMain.handle('admin:set-post-status', (_event, payload) => request(`/admin/posts/${Number(payload?.id)}/status`, {
  method: 'PATCH', token: requireDesktopSession(), body: { status: String(payload?.status || '') },
}));
ipcMain.handle('admin:delete-post', (_event, payload) => request(`/admin/posts/${Number(payload?.id)}`, {
  method: 'DELETE', token: requireDesktopSession(),
}));
ipcMain.handle('admin:block-user', (_event, payload) => request(`/admin/v2/users/${Number(payload?.id)}/block`, {
  method: payload?.blocked ? 'POST' : 'DELETE', token: requireDesktopSession(),
  body: payload?.blocked ? { reason: String(payload?.reason || '').slice(0, 500) } : undefined,
}));
ipcMain.handle('admin:delete-user', (_event, payload) => request(payload?.guest?`/admin/desktop/guest-accounts/${Number(payload?.id)}/remove`:`/admin/v2/users/${Number(payload?.id)}`, {
  method: payload?.guest?'POST':'DELETE', token: requireDesktopSession(),
  body: { reason: String(payload?.reason || 'Удалено администратором').slice(0, 500) },
}));
ipcMain.handle('admin:set-role', (_event, payload) => request(`/admin/desktop/users/${Number(payload?.id)}/role`, {
  method: 'PATCH', token: requireDesktopSession(), body: { role: String(payload?.role || '') },
}));

ipcMain.handle('admin:open-cinema-manager', () => openCinemaWindow());
ipcMain.handle('admin:cinema-titles', (_event, filters = {}) => {
  const query = new URLSearchParams();
  if (filters.q) query.set('q', String(filters.q));
  if (filters.type) query.set('type', String(filters.type));
  return request(`/admin/desktop/cinema/titles?${query.toString()}`, { token: requireDesktopSession() });
});
ipcMain.handle('admin:cinema-title', (_event, id) => request(`/admin/desktop/cinema/titles/${Number(id)}`, { token: requireDesktopSession() }));
ipcMain.handle('admin:cinema-create-title', (_event, payload) => request('/admin/desktop/cinema/titles', {
  method: 'POST', token: requireDesktopSession(), body: payload || {},
}));
ipcMain.handle('admin:cinema-update-title', (_event, payload) => request(`/admin/desktop/cinema/titles/${Number(payload?.id)}`, {
  method: 'PATCH', token: requireDesktopSession(), body: payload?.data || {},
}));
ipcMain.handle('admin:cinema-delete-title', (_event, id) => request(`/admin/desktop/cinema/titles/${Number(id)}`, {
  method: 'DELETE', token: requireDesktopSession(),
}));
ipcMain.handle('admin:cinema-add-episode', (_event, payload) => request(`/admin/desktop/cinema/titles/${Number(payload?.titleId)}/episodes`, {
  method: 'POST', token: requireDesktopSession(), body: payload?.data || {},
}));
ipcMain.handle('admin:cinema-update-episode', (_event, payload) => request(`/admin/desktop/cinema/episodes/${Number(payload?.id)}`, {
  method: 'PATCH', token: requireDesktopSession(), body: payload?.data || {},
}));
ipcMain.handle('admin:cinema-delete-episode', (_event, id) => request(`/admin/desktop/cinema/episodes/${Number(id)}`, {
  method: 'DELETE', token: requireDesktopSession(),
}));

ipcMain.handle('admin:cinema-pick-video', async () => {
  requireDesktopSession();
  const result = await dialog.showOpenDialog({
    title: 'Выберите видео для C-Party',
    properties: ['openFile'],
    filters: [
      { name: 'Видео', extensions: ['mp4', 'webm', 'mov', 'mkv', 'm4v', 'avi'] },
      { name: 'Все файлы', extensions: ['*'] },
    ],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const filePath = result.filePaths[0];
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile()) throw new Error('Выбранный объект не является файлом.');
  const fileId = crypto.randomUUID();
  const record = {
    path: filePath,
    name: path.basename(filePath),
    size: Number(stat.size),
    mimeType: mimeFromName(filePath),
  };
  pickedCinemaFiles.set(fileId, record);
  return { fileId, name: record.name, size: record.size, mimeType: record.mimeType };
});

ipcMain.handle('admin:cinema-upload-video', async (event, fileId) => {
  const token = requireDesktopSession();
  const record = pickedCinemaFiles.get(String(fileId));
  if (!record) throw new Error('Файл не выбран или выбор устарел. Выберите видео заново.');
  const started = await request('/admin/desktop/cinema/uploads', {
    method: 'POST', token, timeoutMs: 30000,
    body: { fileName: record.name, fileSize: record.size, mimeType: record.mimeType },
  });
  const chunkSize = Number(started.chunkSize || 8 * 1024 * 1024);
  const totalChunks = Number(started.totalChunks || Math.ceil(record.size / chunkSize));
  const file = await fs.promises.open(record.path, 'r');
  let nextIndex = 0;
  let loaded = 0;

  const uploadIndex = async (index) => {
    requireDesktopSession();
    const start = index * chunkSize;
    const length = Math.min(chunkSize, record.size - start);
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await file.read(buffer, 0, length, start);
    if (bytesRead !== length) throw new Error(`Не удалось прочитать часть ${index + 1} видео.`);

    let lastError = null;
    for (let attempt = 1; attempt <= CINEMA_UPLOAD_RETRIES; attempt += 1) {
      try {
        requireDesktopSession();
        await requestBinary(`/admin/desktop/cinema/uploads/${encodeURIComponent(started.uploadId)}/chunks/${index}`, buffer, token);
        loaded += bytesRead;
        event.sender.send('admin:cinema-upload-progress', {
          fileId: String(fileId),
          name: record.name,
          loaded,
          total: record.size,
          percent: Math.min(95, Math.max(1, Math.round((loaded / record.size) * 95))),
        });
        return;
      } catch (error) {
        lastError = error;
        if (attempt < CINEMA_UPLOAD_RETRIES) await sleep(350 * attempt);
      }
    }
    throw lastError || new Error(`Не удалось загрузить часть ${index + 1}.`);
  };

  const worker = async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= totalChunks) return;
      await uploadIndex(index);
    }
  };

  try {
    const concurrency = Math.max(1, Math.min(CINEMA_UPLOAD_CONCURRENCY, totalChunks));
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } finally {
    await file.close();
  }

  const completed = await request(`/admin/desktop/cinema/uploads/${encodeURIComponent(started.uploadId)}/complete`, {
    method: 'POST', token, timeoutMs: 120000, body: {},
  });
  pickedCinemaFiles.delete(String(fileId));
  event.sender.send('admin:cinema-upload-progress', {
    fileId: String(fileId), name: record.name, loaded: record.size, total: record.size, percent: 100, complete: true,
  });
  return completed;
});

ipcMain.handle('admin:logout', () => {
  loginToken = '';
  desktopToken = '';
  desktopTokenExpiresAt = 0;
  pickedCinemaFiles.clear();
  if (cinemaWindow && !cinemaWindow.isDestroyed()) cinemaWindow.close();
  return { ok: true };
});
ipcMain.handle('admin:open-site', () => shell.openExternal('https://socialbird.ru'));

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

/* GITUS_GUEST_HISTORY_V1: privileged methods, restricted to desktop session. */
ipcMain.handle('admin:guest-history-list',()=>request('/admin/desktop/guest-history',{token:requireDesktopSession()}));
for(const [action,path] of [['create','create'],['preview','preview'],['restore','restore']]){
 ipcMain.handle('admin:guest-history-'+action,(_e,body)=>request('/admin/desktop/guest-history/'+path,{method:'POST',token:requireDesktopSession(),body,timeoutMs:120000}));
}
ipcMain.handle('admin:guest-history-export',async(_e,archiveId)=>{
 if(!/^[a-f0-9-]{36}$/.test(String(archiveId)))throw Error('Некорректный архив');
 const data=await request('/admin/desktop/guest-history/'+archiveId+'/export',{token:requireDesktopSession(),timeoutMs:60000});
 const out=await dialog.showSaveDialog({defaultPath:'socialbird-guest-'+archiveId+'.json',filters:[{name:'SocialBird history',extensions:['json']}]});
 if(out.canceled||!out.filePath)return {cancelled:true};
 await fs.promises.writeFile(out.filePath,JSON.stringify(data),{mode:0o600});return {ok:true};
});
