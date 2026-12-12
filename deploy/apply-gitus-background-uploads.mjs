import fs from 'node:fs';
const appFile='src/App.tsx';
const cinemaFile='src/pages/CinemaParty.tsx';
let app=fs.readFileSync(appFile,'utf8');
let cinema=fs.readFileSync(cinemaFile,'utf8');
if(!app.includes('GITUS_GLOBAL_ARCHIVE_UPLOADS_V2')){
 const anchor=/<GlobalCallOverlay\s*\/>/;
 if(!anchor.test(app))throw Error('Global overlay integration point not found');
 app='// GITUS_GLOBAL_ARCHIVE_UPLOADS_V2\nimport GlobalArchiveUploads from "@/components/GlobalArchiveUploads";\n'+app.replace(anchor,m=>m+'\n      <GlobalArchiveUploads />');
}
if(!cinema.includes('GITUS_ARCHIVE_DEEP_LINK_V2')){
 const tab=/const \[tab, setTab\] = useState<([^;\n]+)>\("rooms"\);/;
 const match=cinema.match(tab);
 if(!match||!match[1].includes('"archive"'))throw Error('Install the video archive before this update');
 cinema='// GITUS_ARCHIVE_DEEP_LINK_V2\nimport { useLocation as useArchiveLocation } from "react-router-dom";\n'+cinema.replace(tab,(_m,t)=>'const archiveLocation = useArchiveLocation();\n  const [tab, setTab] = useState<'+t+'>(() => new URLSearchParams(archiveLocation.search).get("tab") === "archive" ? "archive" : "rooms");\n  useEffect(() => { if(new URLSearchParams(archiveLocation.search).get("tab") === "archive") setTab("archive"); }, [archiveLocation.key, archiveLocation.search]);');
}
fs.writeFileSync(appFile,app);
fs.writeFileSync(cinemaFile,cinema);
console.log('Global archive panel and deep link wired');
