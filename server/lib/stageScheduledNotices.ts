/** In-app staging must be independent of the mail delivery switch. */
export async function stageScheduledNotices(enabled:boolean, stage:()=>Promise<boolean>, warn:()=>void):Promise<void>{
  if(!enabled)return
  try{if(!await stage())warn()}catch{warn()}
}
