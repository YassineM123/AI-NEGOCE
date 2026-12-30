import test from 'node:test';
import assert from 'node:assert/strict';
import {createModel} from '../src/model.js';
import {fromSharedOverview,sharedRange} from '../src/shared.js';

// Minimal fictitious overview with the shape returned by /api/v1/analytics/overview.
const overview={
  snapshotId:'snap-test',scope:'*',warnings:['DEMONSTRATION'],
  snapshot:{asOf:'2026-12-06',source:'Fixture fictive',storage:'postgres',revision:3,isSynthetic:true},
  insights:{
    warnings:[],summary:{documentCount:30,customerCount:12},
    months:[['2026-07',100.5,10,5],['2026-08',200.25,8,4],['2026-09',300,6,3],['2026-10',400,4,2],['2026-11',500,2,1],['2026-12',600.125,1,1]].map(([month,revenue,documents,customers])=>({month,revenue,documents,customers,closed:true})),
    topCustomers:[{id:'C1',name:'Client A [FICTIF]',revenue:900,documents:9},{id:'C2',name:'Client B [FICTIF]',revenue:100,documents:1}],
    modules:{
      margin:{status:'observed',byFamily:[{family:'Tables',revenue:1500,margin:300}],months:[{month:'2026-12',revenue:600.125,margin:100.125}]},
      articles:{status:'observed',topProducts:[{label:'Table T1',family:'Tables',revenue:1500,quantity:3,documents:2}]},
      stock:{status:'observed_current_snapshot',positions:7,totalValue:1234.5},
      debtPortfolio:{status:'observed_current_snapshot',customerCount:2,
        buckets:[{key:'not_due',amount:10,documents:1},{key:'late_61_90',amount:20,documents:2},{key:'late_91_plus',amount:70,documents:3}],
        topDebtors:[{name:'Client A [FICTIF]',outstanding:80,overdue:70,documents:4}]},
      cash:{status:'observed',months:[{month:'2026-12',amount:50,count:5}]},
      purchases:{status:'observed',months:[{month:'2026-12',amount:40,documents:2}],topSuppliers:[{label:'Fournisseur F [FICTIF]',amount:40,documents:2}]},
    },
  },
};
const m=createModel(null,fromSharedOverview(overview));
const value=(t,id,c)=>{const metric=m.metric[t].find(x=>x.id===id);return m.calc(metric,m.dataFor(t,c),c)};

test('le mode partagé reprend les mois et montants du snapshot PostgreSQL',()=>{
  assert.equal(m.shared,true);
  assert.deepEqual(m.months,['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']);
  const c=m.defaultConfig('sales');
  assert.deepEqual([c.a.from,c.a.to,c.b.from,c.b.to],['2026-10','2026-12','2026-07','2026-09']);
  assert.equal(value('sales','ht',c.a),1500.125);
  assert.equal(value('sales','docs',c.a),7);
});
test('les indicateurs non publiés restent N/D, jamais 0',()=>{
  const c=m.defaultConfig('sales').a;
  for(const id of ['ttc','stamp','gap'])assert.equal(value('sales',id,c),null);
  assert.equal(value('stock','zeroPct',{}),null);
  assert.equal(value('clients','concentration',{client:''}),null);
  assert.equal(value('sales','customers',c),null,'clients distincts non additifs sur plusieurs mois');
  assert.equal(value('sales','customers',{from:'2026-12',to:'2026-12',currency:'TND'}),1);
});
test('créances, stock et achats : unités TND et tranches converties',()=>{
  assert.equal(value('debts','balance',{}),100);
  assert.equal(value('debts','old',{}),70);
  assert.equal(value('debts','oldPct',{}),70);
  assert.equal(value('stock','stockValue',{}),1234.5);
  assert.equal(m.unitFor(m.metric.debts[0],{}),'TND');
  assert.equal(value('purchases','purchaseAmount',{from:'2026-12',to:'2026-12'}),40);
  assert.equal(m.metric.purchases[0].title,'Montant facturé fournisseurs HT');
});
test('un module absent est refusé au lieu d’être affiché partiellement',()=>{
  const broken=structuredClone(overview);broken.insights.modules.cash={status:'not_available',reason:'source absente'};
  assert.throws(()=>fromSharedOverview(broken),/cash/);
});
test('la plage chargée couvre l’année précédente pour les comparaisons A/B',()=>{
  assert.deepEqual(sharedRange({agency:'Sfax',from:'2026-10-01',to:'2026-12-31'}),{agency:'Sfax',from:'2025-01-01',to:'2026-12-31'});
});
