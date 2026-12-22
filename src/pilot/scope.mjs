// Only the information needed to explain the scope before a request.
export function pilotData(report) {
  const stats = new Map(report.P.stats.filter(r => r[1]===0).map(([m,k,j,...v])=>[m+':'+j,v]));
  const cells=new Map(report.ids.map(id=>[id,new Map()]));
  report.P.cells.forEach(([id,country,g,type],i)=>{
    cells.get(id).set([country,g+' g',type].join(' · '),report.P.days[i]);
  });
  const rivals=[report.P.pairs,report.P.nearpairs].map(rows=>{
    const byFirm=new Map(report.ids.map(id=>[id,[]]));
    for(const [id,other,small] of rows) if(!small) byFirm.get(id).push(other);
    return byFirm;
  });
  const firms = report.ids.map(id=>{
    const f=report.f[id];
    const [gap,groups,countries,peers]=stats.get(id+':1');
    const [marketGap,marketGroups,marketCountries,market]=stats.get(id+':0');
    const scope=peers?'peers':market?'market':f.follow?'limited':'outside';
    const row=peers?[gap,groups,countries,peers]:[marketGap,marketGroups,marketCountries,market];
    const [days]=report.M.stats[id][0][30];
    const matched=[];
    for(const [group,daysMask] of cells.get(id)){
      // Bit 6 is the closing day. Similar sellers must also match on another day.
      const hasMatch=rivals[peers?1:0].get(id).some(other=>{
        const common=daysMask & cells.get(other).get(group);
        return (common & 64) && (!peers || (common & 63));
      });
      if(hasMatch) matched.push(group);
    }
    if(matched.length!==row[1]) throw new Error('Pilot kapsamı uyuşmuyor. İşletme '+id);
    const examples=matched.slice(0,3);
    return {id,name:f.n,scope,row,examples,days,stock:f.s[0].a,partial:f.partial};
  });
  return {last:report.days.at(-1),run:report.run,firms,week:report.sector['7']};
}

export function interest(firm, cadence, focus, date) {
  const ready=['peers','market'].includes(firm.scope);
  const subject=ready?'Özel rapor için teklif talebi':'Rapor kapsamı hakkında bilgi talebi';
  const frequency=ready && cadence==='monthly'?'Tek raporun ardından aylık yenileme koşullarını da öğrenmek istiyorum.':'Yalnız tek raporla ilgileniyorum.';
  const lines=[subject,firm.name+' · '+date+' kapanışı',
    ready?'Önceliğim '+focus+'.':'İşletmem için uygun ürün eşleşmeleri oluşursa bilgi almak istiyorum.',
    ready?frequency:'', 'Bu bir sipariş veya ödeme onayı değildir.'];
  return {subject,body:lines.filter(Boolean).join('\n')};
}
