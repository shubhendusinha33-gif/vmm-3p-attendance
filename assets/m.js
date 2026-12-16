/* phone-only motion trigger: replays the entrance animations on load and on tab / filter taps */
(function(){
  if(!window.matchMedia||!matchMedia('(max-width:760px)').matches)return;
  var h=document.documentElement,t;
  function go(ms){h.classList.add('mi');clearTimeout(t);t=setTimeout(function(){h.classList.remove('mi')},ms||1100)}
  go(1400);
  document.addEventListener('click',function(e){
    if(e.target.closest('.mtabs a,.mtabs button,.msub a,.msub button,[data-cat],.mtab'))go(1100)
  },true)
})();
