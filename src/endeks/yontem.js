const search=new URLSearchParams(location.search),params=new URLSearchParams();
if(['7','15','30','tum',document.getElementById('ust').dataset.days].includes(search.get('gun')))params.set('gun',search.get('gun'));
if(['100','200','250','500','1000','diger'].includes(search.get('paket')))params.set('paket',search.get('paket'));
if(params.size)document.querySelectorAll('.panel').forEach(a=>a.href='../?'+params.toString());
