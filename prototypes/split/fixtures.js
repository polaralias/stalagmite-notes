const N = Date.now(), H = 3600000, dy = value => new Date(value + 'T10:00:00').getTime();
const FO=[{id:'f0',n:'Inbox',p:null},{id:'f1',n:'Work',p:null},{id:'f2',n:'Projects',p:'f1'},{id:'f3',n:'Q4 launch',p:'f2'},{id:'f4',n:'Meetings',p:'f1'},{id:'f5',n:'Personal',p:null},{id:'f6',n:'Reading',p:'f5'}];
const D=[
{id:'n1',t:'note',f:'f3',ti:'Q4 launch plan',description:'Goals and scope for the Q4 pricing launch.',pin:1,pri:1,tags:['roadmap','planning'],u:N-H,from:'d1',md:'Pricing changes ship with the **Q4 launch**.\n\n## Goals\n\n- Publish the new pricing page\n- Beta the sync engine\n- Cut onboarding to *two minutes*\n\n> Scope is the only lever we fully control.'},
{id:'n2',t:'note',f:'f4',ti:'Vendor call',pri:2,tags:['vendor'],u:N-30*H,from:'d4',md:'- Quote valid to the end of the month\n- Support is **9 to 5**, UK hours\n\nChase the SLA wording.'},
{id:'n3',t:'note',f:'f2',ti:'Sync engine design',pin:1,pri:1,tags:['roadmap','engineering'],u:N-72*H,from:'d2',md:'Queue edits locally, merge on reconnect.\n\n## Open questions\n\n- Conflict handling\n- Attachment size limits'},
{id:'n4',t:'note',f:'f6',ti:'Reading list',pri:3,tags:['reading'],u:N-220*H,md:'- *Designing Data-Intensive Applications*\n- Something light for the train'},
{id:'n5',t:'note',f:'f0',ti:'Idea: agent-written summaries',pri:0,tags:['engineering'],u:N-2*H,md:'Let agents turn new data entries into draft notes in the Inbox.'},
{id:'n6',t:'note',f:'f4',ti:'Weekly review',pri:2,tags:['planning'],u:N-300*H,md:'## Wins\n\n- Beta invites out\n\n## Slipped\n\n- Survey analysis'},
{id:'d1',t:'data',ti:'pricing-page',from:'s1',d:dy('2026-11-24'),md:'# Pricing\n\n- Free: 100 notes\n- Pro: £6 a month\n- Team: £10 a seat'},
{id:'d2',t:'data',ti:'local-first-software',from:'s2',d:dy('2026-11-18'),md:'# Local-first software\n\n> Your work should not be held hostage by a server.\n\nKey ideas: fast, offline, collaborative.'},
{id:'d3',t:'data',ti:'Weekly metrics',d:dy('2026-11-03'),md:'- Active users: **4,210**\n- Notes created: **1,380**'},
{id:'d4',t:'data',ti:'vendor-contract',from:'s3',d:dy('2026-10-21'),md:'# Vendor contract\n\n- Term: 12 months\n- Notice: 30 days'},
{id:'d5',t:'data',ti:'commonmark-spec',from:'s4',d:dy('2026-09-09'),md:'# CommonMark\n\nReference for markdown edge cases.'},
{id:'d6',t:'data',ti:'survey-2025',from:'s5',d:dy('2025-12-04'),md:'# Customer survey 2025\n\n- Response rate: **38%**'},
{id:'s1',t:'source',k:'html',ti:'pricing-page.html',d:dy('2026-11-24'),md:'Saved page: **Pricing**.\n\nFree, Pro and Team plans.'},
{id:'s2',t:'source',k:'pdf',ti:'local-first-software.pdf',d:dy('2026-11-18'),md:'Saved PDF: **Local-first software**, 18 pages.'},
{id:'s6',t:'source',k:'html',ti:'competitor-teardown.html',d:dy('2026-11-10'),md:'Saved page: **Competitor teardown**. Not converted yet.'},
{id:'s3',t:'source',k:'pdf',ti:'vendor-contract.pdf',d:dy('2026-10-21'),md:'Saved PDF: **Vendor contract**, 6 pages.'},
{id:'s4',t:'source',k:'html',ti:'commonmark-spec.html',d:dy('2026-09-09'),md:'Saved page: **CommonMark spec**.'},
{id:'s5',t:'source',k:'pdf',ti:'survey-2025.pdf',d:dy('2025-12-04'),md:'Saved PDF: **Customer survey 2025**.'}
];
const V=[{id:'v1',n:'Urgent roadmap',folder:null,tags:['roadmap'],pri:1}];
export { FO as folders, D as records, V as views };
