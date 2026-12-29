'use strict';
const xlsx=require('xlsx');

module.exports=function* readSheets(file){
  const book=xlsx.readFile(file,{cellNF:true});
  for(const name of book.SheetNames){
    const sheet=book.Sheets[name],types=[];
    const start=sheet['!ref']&&xlsx.utils.decode_range(sheet['!ref']).s;
    for(const address in sheet){
      const cell=sheet[address];
      // Numeric text survives CSV conversion as a plain value, never an Excel day fraction.
      const numericText=typeof cell.v==='string'&&cell.v.trim()&&Number.isFinite(+cell.v);
      if(cell.t!=='n'&&!numericText)continue;
      const pos=xlsx.utils.decode_cell(address);
      let type='number';
      if(cell.t==='n'&&cell.z&&xlsx.SSF.is_date(cell.z)){
        if(/\[(?:hh?|mm?|ss?)\]/i.test(cell.z))type='elapsed';
        else{
          cell.v=xlsx.utils.format_cell(cell);
          cell.t='s';
          type='date';
        }
      }
      if(!start||pos.r<=start.r)continue;
      const index=pos.c-start.c;
      types[index]=!types[index]||types[index]===type?type:'mixed';
    }
    yield [name,xlsx.utils.sheet_to_csv(sheet,{rawNumbers:true}),types];
  }
};
