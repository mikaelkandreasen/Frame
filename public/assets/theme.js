/* © 2026 Mikael Kældsø Andreasen / SAEM, se LICENSE-DESIGN.md. Sætter tilstand og palette FØR siden tegnes (ingen blink).
   Tilstand: 'system' (følger enheden), 'light' eller 'dark'.  Palette: 'navy' (standard) eller 'green' (RAL 6018/6020).
   Begge valg gemmes i browseren. */
(function(){
  var K='saem_theme',P='saem_palette';
  function get(k,d){try{return localStorage.getItem(k)||d;}catch(e){return d;}}
  function put(k,v,d){try{if(v===d) localStorage.removeItem(k); else localStorage.setItem(k,v);}catch(e){}}
  function apply(){
    var el=document.documentElement,t=get(K,'system'),p=get(P,'navy');
    if(t==='light'||t==='dark') el.dataset.theme=t; else delete el.dataset.theme;
    if(p==='green') el.dataset.palette='green'; else delete el.dataset.palette;
  }
  apply();
  window.saemTheme={
    get:function(){return get(K,'system');},
    set:function(t){put(K,t,'system'); apply();},
    next:function(){var o=['system','light','dark'],n=o[(o.indexOf(this.get())+1)%3]; this.set(n); return n;},
    palette:{
      get:function(){return get(P,'navy');},
      set:function(p){put(P,p,'navy'); apply();},
      next:function(){var n=this.get()==='navy'?'green':'navy'; this.set(n); return n;}
    }
  };
})();
