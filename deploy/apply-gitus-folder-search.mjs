import fs from 'node:fs';
const path='src/components/VideoArchive.tsx';
let s=fs.readFileSync(path,'utf8');
if(s.includes('GITUS_ARCHIVE_FOLDER_SEARCH_V1')){
 if(!s.includes('<ArchiveFolderPicker label="Куда переместить"'))throw Error('Folder picker marker present but component missing');
 console.log('Folder search already applied');
}else{
 const anchor='<Pick label="Куда переместить"';
 if(s.split(anchor).length!==2)throw Error('Expected exactly one destination folder selector');
 s=s.replace(anchor,'<ArchiveFolderPicker label="Куда переместить"');
 s='// GITUS_ARCHIVE_FOLDER_SEARCH_V1\nimport ArchiveFolderPicker from "@/components/ArchiveFolderPicker";\n'+s;
 fs.writeFileSync(path,s);
 console.log('Searchable destination folder picker installed');
}
