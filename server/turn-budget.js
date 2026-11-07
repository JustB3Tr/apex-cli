// Personal turn settings use 0 for unlimited. Funded/shared jobs keep 0 as $0.
export function personalTurnBudget(settings={},environment=process.env){
 const configured=settings.maxTurnUSD;
 let cap=Number.isFinite(configured)&&configured>=0?(configured===0?null:configured):1;
 const raw=environment.APEX_MAX_TURN_USD;
 if(raw!==undefined&&raw!==''){
  const limit=Number(raw);
  if(!Number.isFinite(limit)||limit<0)throw Error('APEX_MAX_TURN_USD must be nonnegative');
  if(limit>0)cap=cap===null?limit:Math.min(cap,limit);
 }
 return cap;
}
export const budgetLabel=value=>value===null?'No limit':'$'+Number(value).toFixed(4);
