'use strict';

// Consume literal examples, escapes and comments before looking for chapter commands.
const tokens=/\\begin\{(verbatim\*?|Verbatim|lstlisting|minted)\}[\s\S]*?\\end\{\1\}|\\verb\*?([^a-zA-Z\s])[^\r\n]*?\2|%[^\n]*|\\(input|include|includeonly)(\s*)\{([^{}]*)\}|\\input(\s+)([^\s{}\\%]+)|\\./g;

module.exports=function mapChapters(text,visit){
  return text.replace(tokens,(whole,env,sep,command,gap,names,space,bare)=>{
    if(bare){
      const next=visit(bare,'input');
      return '\\input'+space+(/\s/.test(next)?'{'+next+'}':next);
    }
    if(!command)return whole;
    const update=value=>{
      const name=value.replace(/%[^\n]*\n[ \t]*/g,'').trim();
      if(!name||name.includes('\\'))return value;
      const next=visit(name,command);
      return next===name?value:value.replace(value.trim(),()=>next);
    };
    const changed=command==='includeonly'?names.split(',').map(update).join(','):update(names);
    return '\\'+command+gap+'{'+changed+'}';
  });
};
