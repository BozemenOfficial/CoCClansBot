/* Поиск хранит выбранный тег отдельно: текст ника никогда не заменяет проверку владения. */
window.PlayerPicker=class PlayerPicker {
  constructor(root){
    this.root=root;this.input=root.querySelector('[role="combobox"]');this.value=root.querySelector('input[type="hidden"]');
    this.list=root.querySelector('[role="listbox"]');this.status=root.querySelector('[role="status"]');this.players=[];this.active=-1;
    const reveal=document.createElement('div');
    reveal.className='picker-reveal';
    const clip=document.createElement('div');
    this.list.before(reveal);
    reveal.append(clip);
    clip.append(this.list);
    const field=root.querySelector('.picker-field');
    let wasOpenOnPress;
    // Focus and blur can run between pointerdown and click.
    field.addEventListener('pointerdown',()=>{wasOpenOnPress=!this.list.hidden;});
    field.addEventListener('pointercancel',()=>{wasOpenOnPress=undefined;});
    field.addEventListener('mousedown',event=>{
      if(event.target!==this.input)event.preventDefault();
    });
    const openCurrentQuery=()=>this.open(this.value.value?'':this.input.value);
    this.input.addEventListener('focus',openCurrentQuery);
    field.addEventListener('click',event=>{
      const wasOpen=(event.detail>0?wasOpenOnPress:undefined)??!this.list.hidden;
      wasOpenOnPress=undefined;
      if(wasOpen){
        this.close();
      }else{
        this.input.focus();
        if(this.list.hidden)openCurrentQuery();
      }
    });
    this.input.addEventListener('input',()=>{const tag=this.input.value.trim().toUpperCase();
      if (/^#[0289PYLQGRJCUV]{3,14}$/.test(tag)){this.select(tag);return;}
      this.value.value='';this.input.setCustomValidity('Выбери ник из списка или введи Player Tag.');this.open(this.input.value);});
    this.input.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();this.close();return;}
      if(['ArrowDown','ArrowUp'].includes(event.key)){
        event.preventDefault();if(this.list.hidden)this.open('');
        if(!this.filtered.length)return;
        this.active=this.active<0?(event.key==='ArrowDown'?0:this.filtered.length-1):(this.active+(event.key==='ArrowDown'?1:-1)+this.filtered.length)%this.filtered.length;this.highlight();
      }
      if(event.key==='Enter' && !this.list.hidden){event.preventDefault();if(this.filtered.length)this.select(this.filtered[Math.max(0,this.active)].tag);}
    });
    this.list.addEventListener('mousedown',event=>event.preventDefault());
    document.addEventListener('pointerdown',event=>{if(!root.contains(event.target))this.close();});
    this.input.addEventListener('blur',()=>this.close());
    this.setPlayers([]);
  }
  setPlayers(players,selected=this.value.value){
    const editing=!this.list.hidden && !this.value.value;const query=this.input.value;
    this.players=players;this.select(editing?'':selected);
    if(editing){this.input.value=query;this.open(query);}
  }
  select(tag){
    const player=this.players.find(p=>p.tag===tag);
    const valid=/^#[0289PYLQGRJCUV]{3,14}$/.test(tag);
    this.value.value=player?.tag||(valid?tag:'');this.input.value=player?.name||(valid?tag:'');
    this.input.setCustomValidity(valid?'':'Выбери ник из списка или введи Player Tag.');this.close();
  }
  open(query){
    this.filtered=this.players.filter(p=>p.name.toLocaleLowerCase('ru-RU').includes(query.trim().toLocaleLowerCase('ru-RU')));
    this.active=-1;this.list.replaceChildren();
    for(const [index,player] of this.filtered.entries()){
      const option=document.createElement('button');option.type='button';option.role='option';option.tabIndex=-1;
      option.id=this.list.id+'-'+index;option.textContent=player.name;option.setAttribute('aria-selected',String(player.tag===this.value.value));
      option.addEventListener('click',()=>{this.select(player.tag);this.input.blur();});this.list.append(option);
    }
    this.list.hidden=false;this.list.inert=false;this.input.setAttribute('aria-expanded','true');this.input.removeAttribute('aria-activedescendant');
    this.status.textContent=this.filtered.length?'Найдено: '+this.filtered.length:'Ник не найден';
    this.status.hidden=false;
  }
  highlight(){
    for(const [index,option] of [...this.list.children].entries())option.classList.toggle('highlighted',index===this.active);
    const option=this.list.children[this.active];if(option){this.input.setAttribute('aria-activedescendant',option.id);const bounds=this.list.getBoundingClientRect();
      const row=option.getBoundingClientRect();
      if(row.top<bounds.top)this.list.scrollTop+=row.top-bounds.top;
      else if(row.bottom>bounds.bottom)this.list.scrollTop+=row.bottom-bounds.bottom;}
  }
  close(){this.list.hidden=true;this.list.inert=true;this.status.hidden=true;this.input.setAttribute('aria-expanded','false');this.input.removeAttribute('aria-activedescendant');}
};

/* Родной select хранит значение для существующей логики; пользователь видит единый список приложения. */
window.StyledSelect=class StyledSelect {
  constructor(select, {animated=false}={}){
    this.animated=animated;
    this.select=select;select.hidden=true;
    this.root=document.createElement('div');this.root.className='styled-select';
    this.button=document.createElement('button');this.button.type='button';this.button.className='select-trigger';
    this.button.id=select.id+'-trigger';this.button.role='combobox';this.button.setAttribute('aria-expanded','false');
    this.list=document.createElement('div');this.list.className='picker-options';this.list.role='listbox';this.list.id=select.id+'-options';this.list.hidden=true;
    this.button.setAttribute('aria-controls',this.list.id);this.button.setAttribute('aria-haspopup','listbox');
    const label=document.querySelector('label[for="'+select.id+'"]');if(label){label.htmlFor=this.button.id;this.list.setAttribute('aria-label',label.textContent);}
    select.after(this.root);
    this.root.append(this.button);
    if(animated){
      this.root.classList.add('animated-select');
      const reveal=document.createElement('div');
      const clip=document.createElement('div');
      reveal.className='picker-reveal';
      reveal.append(clip);
      clip.append(this.list);
      this.root.append(reveal);
    }else this.root.append(this.list);
    this.button.addEventListener('click',()=>{if(this.select.disabled)return;if(this.list.hidden)this.open();else this.close();});
    this.button.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();this.close();}
      if(['ArrowDown','ArrowUp'].includes(event.key)){
        event.preventDefault();if(this.list.hidden){this.open();return;}
        if(!this.list.children.length)return;
        this.active=(this.active+(event.key==='ArrowDown'?1:-1)+this.list.children.length)%this.list.children.length;this.highlight();
      }
      if(event.key==='Enter' && !this.list.hidden){event.preventDefault();this.list.children[this.active]?.click();}
    });
    this.list.addEventListener('pointerdown',event=>event.preventDefault());
    this.button.addEventListener('blur',()=>this.close());
    document.addEventListener('pointerdown',event=>{if(!this.root.contains(event.target))this.close();});
    select.addEventListener('change',()=>this.refresh());this.refresh();
  }
  refresh(){
    this.close();
    const label=document.createElement('span');label.textContent=this.select.selectedOptions[0]?.textContent||'Нет доступных групп';
    // Та же SVG-геометрия Lucide ChevronDown, что и у поля поиска ника. Лицензия: icons.LICENSE.txt.
    const arrow=document.createElementNS('http://www.w3.org/2000/svg','svg');arrow.setAttribute('viewBox','0 0 24 24');arrow.setAttribute('aria-hidden','true');arrow.classList.add('select-chevron');
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','m6 9 6 6 6-6');arrow.append(path);
    this.button.replaceChildren(label,arrow);this.button.disabled=this.select.disabled||!this.select.options.length;
  }
  open(){
    this.list.replaceChildren();
    for(const [index,source] of [...this.select.options].entries()){
      const option=document.createElement('button');option.type='button';option.role='option';option.tabIndex=-1;
      option.id=this.list.id+'-'+index;option.textContent=source.textContent;option.disabled=source.disabled;option.setAttribute('aria-selected',String(source.selected));
      option.addEventListener('click',()=>{this.select.value=source.value;this.select.dispatchEvent(new window.Event('change',{bubbles:true}));this.refresh();this.button.focus();});this.list.append(option);
    }
    this.active=Math.max(0,this.select.selectedIndex);this.list.hidden=false;this.list.inert=false;this.button.setAttribute('aria-expanded','true');if(!this.animated)this.list.scrollIntoView({block:'nearest'});this.highlight();
  }
  highlight(){for(const [index,option] of [...this.list.children].entries())option.classList.toggle('highlighted',index===this.active);const option=this.list.children[this.active];if(option){this.button.setAttribute('aria-activedescendant',option.id);if(!this.animated)option.scrollIntoView({block:'nearest'});}}
  close(){this.list.hidden=true;this.list.inert=true;this.button.setAttribute('aria-expanded','false');this.button.removeAttribute('aria-activedescendant');}
};
