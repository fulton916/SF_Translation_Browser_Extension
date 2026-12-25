import { locate, SOURCE } from '../../src/locator.js';
import { rowFor } from '../../src/pageCheck.js';
import fs from 'fs';
const F=(name,label,type='string',custom=false)=>({name,label,type,custom,picklistValues:[]});
const base=[['Industry','Industry',"Secteur d'activité"],['Phone','Account Phone','Téléphone'],['Website','Website','Site Web'],['NumberOfEmployees','Employees','Employés']];
const cust=[['CustomerPriority__c','Customer Priority'],['SLAExpirationDate__c','SLA Expiration Date'],['UpsellOpportunity__c','Upsell Opportunity']];
const mk=(fr,fixed)=>({name:'Account',label:fr?'Compte':'Account',labelPlural:fr?'Comptes':'Accounts',custom:false,quickActions:[],recordTypeInfos:[],
 fields:[...base.map(([n,e,f])=>F(n,fr?f:e)),...cust.map(([n,l])=>F(n,fr&&fixed&&n==='CustomerPriority__c'?'Priorité client':l,'picklist',true))]});
const run=(text,api,fixed)=>{const org={userLanguage:'fr',defaultLanguage:'en_US',customLabels:[],labelTranslations:[],objects:[mk(true,fixed)],tabs:[],apps:[],validationRules:[],paths:[],masterDescribes:{Account:mk(false)}};
 const r=locate({text,org,describes:[mk(true,fixed)],hints:{tags:['span'],fieldPart:'label',selectionNames:[`sfdc:RecordField.Account.${api}`]}});
 return {results:r.results,language:{user:'fr',orgDefault:'en_US'}}};
const main=run('Customer Priority','CustomerPriority__c');
const items=[['SLA Expiration Date','SLAExpirationDate__c'],['Upsell Opportunity','UpsellOpportunity__c'],['Priorité client','CustomerPriority__c'],...base.map(b=>[b[2],b[0]])];
const rows=items.map(([t,a])=>rowFor({text:t,kind:'label',field:a},run(t,a,true),{Account:mk(false)}));
console.log(JSON.stringify(main,null,1)); console.log(rows.map(r=>[r.text,r.status,r.note,r.card?.source,r.card?.confidence].join(' | ')).join('\n'));
fs.writeFileSync('data.js','window.DATA='+JSON.stringify({main:main.results[0],rows}));
