import {gridStep as step} from './positions.mjs';

// Each column records the first available grid row, including the gutter.
export function packPanels(items, width) {
  const columns = Math.floor((width + step) / step);
  let best = {height:Infinity,items:[]};
  const orders = [
    r => r.height, r => r.width, r => r.width*r.height,
    r => r.width+r.height, r => Math.max(r.width,r.height), () => 0
  ];
  for (const weight of orders) {
    const sorted = [...items].sort((a,b)=>weight(b)-weight(a));
    for (let first=0;first<sorted.length;first++) {
      const order = sorted.slice();
      order.unshift(...order.splice(first,1));
      const skyline = Array(columns).fill(0);
      const placed = [];
      let height = 0;
      for (const item of order) {
        const span = Math.ceil(item.width/step)+1;
        let row = Infinity, left = 0;
        for (let i=0; i<=columns-span; i++) {
          let y=0;
          for (let j=i;j<i+span;j++) y=Math.max(y,skyline[j]);
          if (y<row) {left=i;row=y;}
          if (row===0) break;
        }
        height = Math.max(height,row*step+item.height);
        if (height>=best.height) break;
        skyline.fill(row+Math.ceil(item.height/step)+1,left,left+span);
        placed.push({...item,x:left*step,y:row*step});
      }
      if (height<best.height) best={height,items:placed};
    }
  }
  return best;
}
