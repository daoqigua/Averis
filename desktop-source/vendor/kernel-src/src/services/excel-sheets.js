'use strict';
const xlsx=require('xlsx');

module.exports=function* readSheets(file){
  const book=xlsx.readFile(file,{cellNF:true});
  for(const name of book.SheetNames){
    const sheet=book.Sheets[name];
    for(const address in sheet){
      const cell=sheet[address];
      if(cell.t!=='n'||!cell.z||!xlsx.SSF.is_date(cell.z))continue;
      // Elapsed time is a number of days, even beyond 24 hours. Keep calendar dates as text.
      if(!/\[(?:hh?|mm?|ss?)\]/i.test(cell.z)){
        cell.v=xlsx.utils.format_cell(cell);
        cell.t='s';
      }
    }
    yield [name,xlsx.utils.sheet_to_csv(sheet,{rawNumbers:true})];
  }
};
