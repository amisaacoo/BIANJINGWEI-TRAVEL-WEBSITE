"""本地分块色彩分析、近邻匹配与作品渲染。"""
import io
import math
from collections import Counter, OrderedDict

from PIL import Image, ImageOps

from .store import ArchiveError

SHAPES = {'square': (1,1), 'landscape': (4,3), 'portrait': (3,4)}
MAX_CELLS = 12000
MAT = (235,231,220)
_RESAMPLE = Image.Resampling.LANCZOS
_LINEAR = tuple(((x/255+.055)/1.055)**2.4 if x>10 else x/3294.6 for x in range(256))


def lab(color):
    r,g,b = (_LINEAR[value] for value in color)
    xyz = ((.412456*r+.357576*g+.180438*b)/.95047, .212673*r+.715152*g+.072175*b,
           (.019334*r+.119192*g+.950304*b)/1.08883)
    x,y,z = (value**(1/3) if value>.008856 else 7.787*value+16/116 for value in xyz)
    return 116*y-16,500*(x-y),200*(y-z)


def descriptor(image):
    pixels = list(image.convert('RGB').resize((2,2),Image.Resampling.BOX).get_flattened_data())
    average = tuple(round(sum(color[i] for color in pixels)/4) for i in range(3))
    light, a, b = lab(average)
    detail = tuple(lab(color)[0]-light for color in pixels)
    return (light,a,b,*detail),average


def tile_image(image, size, crop):
    image = image.convert('RGB')
    if crop:
        return ImageOps.fit(image,size,_RESAMPLE)
    fitted = ImageOps.contain(image,size,_RESAMPLE)
    tile = Image.new('RGB',size,MAT)
    tile.paste(fitted,((size[0]-fitted.width)//2,(size[1]-fitted.height)//2))
    return tile


class _Node:
    __slots__=('items','value','axis','left','right','parent','remaining')

    def __init__(self, entry, axis, parent):
        self.value,items=entry
        self.items=OrderedDict.fromkeys(items)
        self.axis=axis
        self.parent=parent
        self.left=self.right=None
        self.remaining=len(items)


class ColorIndex:
    def __init__(self, entries):
        self.nodes={}
        groups={}
        for key,value in entries:
            groups.setdefault(value,[]).append(key)

        def build(items, depth=0, parent=None):
            if not items:
                return None
            axis=depth%3
            items.sort(key=lambda item:item[0][axis])
            middle=len(items)//2
            node=_Node(items[middle],axis,parent)
            node.left=build(items[:middle],depth+1,node)
            node.right=build(items[middle+1:],depth+1,node)
            for key in node.items:
                self.nodes[key]=node
            node.remaining+=(node.left.remaining if node.left else 0)+(node.right.remaining if node.right else 0)
            return node

        self.root=build(list(groups.items()))

    def discard(self, item):
        node=self.nodes[item]
        if item not in node.items:
            return
        del node.items[item]
        while node is not None:
            node.remaining-=1
            node=node.parent

    def rotate(self,item):
        node=self.nodes[item]
        if item in node.items:
            node.items.move_to_end(item)

    def nearest(self, goal, excluded):
        best=None
        distance=float('inf')

        def search(node):
            nonlocal best,distance
            if not node or not node.remaining:
                return
            delta=goal[node.axis]-node.value[node.axis]
            near, far=(node.left,node.right) if delta<0 else (node.right,node.left)
            search(near)
            item=next((key for key in node.items if key not in excluded),None)
            if item is not None:
                error=sum((x-y)**2 for x,y in zip(goal,node.value))
                if error<distance:
                    best,distance=item,error
            if delta*delta<=distance:
                search(far)

        search(self.root)
        return best,distance


def grid_for(width,height,options):
    tw,th=SHAPES[options['shape']]
    cols=options['columns']
    rows=max(2,round(cols*height*tw/(width*th)))
    if rows>160 or cols*rows>MAX_CELLS:
        highest=min(140,math.floor(math.sqrt(MAX_CELLS*width*th/(height*tw))),math.floor(160*width*th/(height*tw)))
        raise ArchiveError(f'此比例下格数过多，请将横向密度降至 {max(4,highest)} 列以内，或换用更接近方形的目标图。')
    return cols,rows,tw,th


def match(target, candidates, options, update):
    cols,rows,tw,th=grid_for(*target.size,options)
    count=cols*rows
    if not candidates:
        raise ArchiveError('没有可用的旅行照片，请扩大筛选范围。')
    limit=1 if not options['repeat'] else (options['repeat_limit'] or count)
    if len(candidates)*limit<count:
        raise ArchiveError(f'网格需要 {count} 格，当前 {len(candidates)} 张照片按重复上限只能填 {len(candidates)*limit} 格。')
    if options['mode']=='coverage' and len(candidates)>count:
        raise ArchiveError(f'要让 {len(candidates)} 张照片都参与，需要至少同样多的格子。请增加密度或缩小照片范围。')
    strength=options['strength']/100
    structure=.45*(1-strength)+.06
    saturation=.42+.52*strength

    def weighted(value):
        return (value[0],value[1]*saturation,value[2]*saturation,*(x*structure for x in value[3:]))

    values=[(pk,weighted(feature)) for pk,feature in candidates]
    available=ColorIndex(values)
    unused=ColorIndex(values) if options['mode']=='coverage' else None
    pixels=target.resize((cols*2,rows*2),_RESAMPLE)
    cells=[None]*count
    tints=[None]*count
    counts=Counter()
    drift=0
    for y in range(rows):
        for x in (range(cols) if y%2==0 else range(cols-1,-1,-1)):
            index=y*cols+x
            feature,color=descriptor(pixels.crop((x*2,y*2,x*2+2,y*2+2)))
            blocked={cells[index-cols]} if y else set()
            if (y%2==0 and x) or (y%2==1 and x<cols-1):
                blocked.add(cells[index+(-1 if y%2==0 else 1)])
            source=unused if unused and unused.root.remaining else available
            goal=weighted(feature)
            chosen,error=source.nearest(goal,set())
            if chosen in blocked:
                alternate,alternate_error=source.nearest(goal,blocked)
                if alternate is not None and alternate_error<=error+(.60+.44*(1-strength))*140:
                    chosen,error=alternate,alternate_error
            cells[index],tints[index]=chosen,color
            counts[chosen]+=1
            if unused:
                unused.discard(chosen)
            if counts[chosen]>=limit:
                available.discard(chosen)
            else:
                available.rotate(chosen)
            drift+=error
        update((y+1)/rows)
    ids=list(counts)
    slots={photo_id:index for index,photo_id in enumerate(ids)}
    max_tint={'fidelity':.25,'original':0.,'balanced':.15,'coverage':.14,'selection':.16}
    tint=round(max_tint[options['mode']]*(.30+.70*strength),3) if options['correct'] else 0
    return ids,{'cols':cols,'rows':rows,'tile_width':tw,'tile_height':th,'cells':[slots[pk] for pk in cells],
                'colors': ['%02x%02x%02x'%color for color in tints] if tint else [],'tint':tint,
                'candidate_count':len(candidates),'used':len(ids),'fit_error':round(math.sqrt(drift/count),1)}


def render(result, paths, settings, *, cap, tile_pixels, update=lambda _:None, partial=None):
    cols,rows=result['cols'],result['rows']
    tw,th=result['tile_width'],result['tile_height']
    step=min(tile_pixels/max(tw,th),cap/max(cols*tw,rows*th))
    size=max(1,round(tw*step)),max(1,round(th*step))
    composite=Image.new('RGB',(cols*size[0],rows*size[1]),MAT)
    cache=OrderedDict()
    for index,slot in enumerate(result['cells']):
        if slot in cache:
            tile=cache[slot]
            cache.move_to_end(slot)
        else:
            try:
                with Image.open(paths[slot]) as image:
                    tile=tile_image(image,size,settings['crop'])
            except OSError as exc:
                raise ArchiveError('部分旅行照片文件无法读取，作品未生成。') from exc
            cache[slot]=tile
            if len(cache)>200:
                cache.popitem(last=False)
        if result['tint']:
            tile=Image.blend(tile,Image.new('RGB',size,'#'+result['colors'][index]),result['tint'])
        composite.paste(tile,((index%cols)*size[0],(index//cols)*size[1]))
        if index%cols==cols-1:
            update((index+1)/len(result['cells']))
            if partial and (index+1)//cols==max(1,rows//2):
                proof=composite.copy()
                proof.thumbnail((560,560),_RESAMPLE)
                quick=io.BytesIO()
                proof.save(quick,format='JPEG',quality=80)
                partial(quick.getvalue())
    output=io.BytesIO()
    composite.save(output,format='JPEG',quality=92,subsampling=0)
    return output.getvalue()
