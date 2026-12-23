/* The front page is for people meeting Jasmine. Studio leaves this note once someone has a workspace open here, and
   removes it when they sign out. Served as a plain script so nothing is painted before the move. */
try { if (localStorage.getItem('jasmine.workspace') === 'open' && !location.hash && !new URLSearchParams(location.search).has('welcome')) location.replace('/home' + location.search); } catch { /* private mode: stay */ }
