type Operator = { id:string; app_metadata?:Record<string,unknown>; is_anonymous?:boolean }
export async function verifyCommunityMailOperator<T extends Operator>(user:T|null, readRole:()=>Promise<unknown>):Promise<T|null>{
 if(!user||user.is_anonymous)return user;
 const mailRole=user.app_metadata?.mail_role;
 if(mailRole!=='admin'&&mailRole!=='operator')return user;
 const communityRole=await readRole();
 if(communityRole!=='Admin'&&communityRole!=='Super Admin')return {...user,app_metadata:{...user.app_metadata,mail_role:null}};
 return user;
}
