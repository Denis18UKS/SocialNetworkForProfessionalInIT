import fs from 'node:fs';
const path='src/pages/admin/AdminConsole.tsx';
fs.writeFileSync(path,'import { useAuth } from "@/pages/AuthContext";\nimport { Link } from "react-router-dom";\nexport default function AdminConsole(){const {isAuthenticated,role}=useAuth();if(!isAuthenticated||role!=="admin")return <div className="p-6 text-center">Доступ только для администратора. <Link className="text-primary underline" to="/login">Войти</Link></div>;return <iframe src="/admin-console/index.html" title="SocialBIRD Admin" referrerPolicy="no-referrer" className="block h-[calc(100dvh-120px)] min-h-[480px] w-full rounded-xl border bg-background"/>;}\n');
const appPath='src/App.tsx',sidebarPath='src/components/AppSidebar.tsx';
let app=fs.readFileSync(appPath,'utf8'),sidebar=fs.readFileSync(sidebarPath,'utf8');
if(!app.includes('GITUS_ADMIN_CONSOLE_V1')){
 const anchor='<Route path="/admin/users" element={<AdminUsers />} />';
 if(!app.includes(anchor))throw Error('Missing admin route');
 app='// GITUS_ADMIN_CONSOLE_V1\nimport AdminConsole from "./pages/admin/AdminConsole";\n'+app.replace(anchor,anchor+'\n                <Route path="/admin/console" element={<AdminConsole />} />');
}
if(!sidebar.includes('/admin/console')){
 const anchor='const adminItems: NavItem[] = [';
 if(!sidebar.includes(anchor))throw Error('Missing admin menu');
 sidebar=sidebar.replace(anchor,anchor+'\n    { title: "Полная админка", url: "/admin/console", icon: Settings },');
}
fs.writeFileSync(appPath,app);fs.writeFileSync(sidebarPath,sidebar);

// Theme-aware table hover in legacy admin routes; preserve all existing behavior.
for(const f of ['src/pages/admin/AdminUsers.tsx','src/pages/admin/Moderation.tsx']){
 const old=fs.readFileSync(f,'utf8');
 const next=old.replaceAll('className="hover:bg-gray-50"','className="hover:bg-muted/50 transition-colors"');
 fs.writeFileSync(f,next);
}
