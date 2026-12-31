'use strict';

// Consume literal examples, escapes and comments before looking for chapter commands.
const tokens=/\\begin(?:\s|%[^\n]*\n)*\{(verbatim\*?|Verbatim|lstlisting|minted|comment)\}[\s\S]*?\\end\s*\{\1\}|\\verb(?![a-zA-Z])\*?\s*(\S)[^\r\n]*?\2|%[^\n]*|\\(input|include|includeonly)((?:\s|%[^\n]*\n)*)\{((?:[^{}%]|%[^\n]*\n)*)\}|\\input((?:\s|%[^\n]*\n)+|(?="))("[^"\r\n]+"|[^\s{}\\%"]+)|\\(?:documentclass|iftrue|iffalse|else|fi)(?![a-zA-Z@])|\\end(?:\s|%[^\n]*\n)*\{document\}|\\./g;

module.exports=function mapChapters(text,visit){
  const branches=[];
  let ended=false;
  return text.replace(tokens,(whole,env,sep,command,gap,names,space,bare)=>{
    if(whole==='\\iftrue'||whole==='\\iffalse')branches.push(whole==='\\iftrue');
    else if(branches.length&&whole==='\\else')branches[branches.length-1]=!branches.at(-1);
    else if(whole==='\\fi')branches.pop();
    if(ended||branches.includes(false))return whole;
    if(whole.startsWith('\\end'))ended=true;
    const rewrite=(name,kind)=>kind==='input'&&name.startsWith('"')&&name.endsWith('"')
      ?'"'+visit(name.slice(1,-1),kind)+'"':visit(name,kind);
    if(bare){
      const next=rewrite(bare,'input');
      return '\\input'+space+(!next.startsWith('"')&&/\s/.test(next)?'{'+next+'}':next);
    }
    if(!command)return whole;
    const update=value=>{
      const plain=value.replace(/%[^\n]*\n[ \t]*/g,'');
      const name=plain.trim();
      if(!name||name.includes('\\'))return value;
      const next=rewrite(name,command);
      if(next===name)return value;
      // Replace only the filename span in uncommented text. Retain comments and indentation.
      const start=plain.indexOf(name),end=start+name.length;
      let offset=0;
      return value.replace(/%[^\n]*\n[ \t]*|[^%]+/g,part=>{
        if(part.startsWith('%'))return part;
        const from=offset;offset+=part.length;
        if(offset<=start||from>=end)return part;
        return (from<=start?part.slice(0,start-from)+next:'')+part.slice(end-from);
      });
    };
    const changed=command==='includeonly'?names.replace(/(?:[^,%]|%[^\n]*\n)+/g,update):update(names);
    return '\\'+command+gap+'{'+changed+'}';
  });
};

module.exports.isMain=text=>text.match(tokens)?.includes('\\documentclass');
