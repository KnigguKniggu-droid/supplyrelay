#!/usr/bin/env python3
"""Reproduce SupplyRelay's annotated demo video using the actual allocation engine.

Usage: python scripts/make-demo.py
Requirements: Node.js, Pillow, ffmpeg (system fonts Open Sans and DejaVu Sans Mono).
The illustrated panels are not screen captures. All inputs/results are fictional.
"""
from pathlib import Path
from functools import lru_cache
from PIL import Image, ImageDraw, ImageFont
import subprocess, json, math, argparse

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "dist" / "demo.mp4"
W, H, FPS = 1280,720,15
DURATIONS=[7,8,10,8,11,7,10,7]
TOTAL=sum(DURATIONS)
P="#f5f5ee"; INK="#192b25"; MUT="#697970"; GREEN="#246343"; MINT="#cce5c8"; LIGHT="#e9f2e6"; LINE="#dfe4dc"; ORANGE="#bb512e"; OLT="#f9e9df"; WHITE="#ffffff"; DEEP="#172d25"; GOLD="#95631e"
FONT_ROOT=Path("/usr/share/fonts/truetype/open-sans")
@lru_cache(maxsize=96)
def font(size, weight="regular"):
    path={"regular": "OpenSans-Regular.ttf", "bold": "OpenSans-Bold.ttf","semibold":"OpenSans-Semibold.ttf","light":"OpenSans-Light.ttf"}.get(weight)
    if weight=="mono": return ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",size)
    return ImageFont.truetype(str(FONT_ROOT/path),size)

def run_engine():
    code = """
import {seedState, solve, ITEMS} from './dist/engine.mjs';
let s=seedState(), priority=solve(s,'priority'), fifo=solve(s,'fifo');
let receipts=priority.lines.filter(x=>x.requestId==='r-005');
let committed=structuredClone(s);
committed.committed=receipts.map(x=>({...x,status:'dispatched'}));
let post=solve(committed,'priority');
committed.vehicles.find(x=>x.id==='v-south').active=false;
let shock=solve(committed,'priority');
console.log(JSON.stringify({s,priority,fifo,receipts,post,shock,ITEMS}));
"""
    return json.loads(subprocess.check_output(["node","--input-type=module","-e",code],cwd=ROOT,text=True))
D=run_engine()
S=D["s"]; Q=D["priority"]["metrics"]; F=D["fifo"]["metrics"]; SH=D["shock"]["metrics"]
LOCK=sum(x["qty"] for x in D["shock"]["lines"] if x["status"]!="planned")
STOCK=sum(S["inventory"].values())
assert (STOCK,Q["requested"],len(S["vehicles"]),Q["totalCU"])==(180,279,5,246)
assert (F["criticalAllocated"],Q["criticalAllocated"],F["allocated"],Q["allocated"],SH["criticalAllocated"],LOCK)==(36,126,160,139,110,34)

def text(d,xy,value,size=24,color=INK,weight="regular",anchor=None):
    d.text(xy,str(value),fill=color,font=font(size,weight),anchor=anchor)
def box(d,x,y,w,h,fill=WHITE,outline=LINE,r=16,width=1):
    d.rounded_rectangle((x,y,x+w,y+h),r,fill=fill,outline=outline,width=width)
def line(d,xy,fill=LINE,width=1): d.line(xy,fill=fill,width=width)
def dot(d,x,y,r,c): d.ellipse((x-r,y-r,x+r,y+r),fill=c)
def pill(d,x,y,t,fill=LIGHT,fg=GREEN):
    w=font(14,"semibold").getlength(t)+22
    box(d,x,y,w,27,fill,fill,6)
    text(d,(x+11,y+13.5),t,14,fg,"semibold","lm")
    return w
def icon_box(d,x,y,s=36,c=GREEN):
    # Physical package, reminiscent of the site mark
    d.polygon([(x,y+s*.28),(x+s*.5,y),(x+s,y+s*.28),(x+s*.5,y+s*.58)],outline=c,width=2)
    d.line([(x,y+s*.28),(x,y+s*.71),(x+s*.5,y+s),(x+s,y+s*.71),(x+s,y+s*.28)],fill=c,width=2)
    d.line([(x+s*.5,y+s*.58),(x+s*.5,y+s)],fill=c,width=2)

def arrow(d,x,y,xx,yy,c=GREEN,w=3):
    line(d,[(x,y),(xx,yy)],c,w)
    ang=math.atan2(yy-y,xx-x)
    a=10
    line(d,[(xx-a*math.cos(ang-.6),yy-a*math.sin(ang-.6)),(xx,yy),(xx-a*math.cos(ang+.6),yy-a*math.sin(ang+.6))],c,w)

def linewrap(s,px,size,weight="regular"):
    a=[]; line_=""
    for word in s.split():
        q=(line_+" "+word).strip()
        if font(size,weight).getlength(q)>px and line_:
            a.append(line_); line_=word
        else: line_=q
    if line_: a.append(line_)
    return a

def wrapped(d,x,y,t,maxw,size=24,color=MUT,weight="regular",lh=None):
    for i,a in enumerate(linewrap(t,maxw,size,weight)):
        text(d,(x,y+i*(lh or int(size*1.45))),a,size,color,weight)

def base(i,sub,title,caption):
    im=Image.new("RGB",(W,H),P); d=ImageDraw.Draw(im)
    # Brand rail and editorial page heading. All scenes are labeled as illustration.
    icon_box(d,47,30,30)
    text(d,(89,42),"SupplyRelay",23,INK,"bold","lm")
    text(d,(260,43),"COMMUNITY LOGISTICS",12,MUT,"semibold","lm")
    pill(d,976,29,"FICTIONAL DEMO SCENARIO")
    line(d,[(46,82),(1234,82)],LINE,2)
    text(d,(49,102),f"{str(i+1).zfill(2)}  /  {sub.upper()}",15,GREEN,"semibold")
    text(d,(45,130),title,44,INK,"semibold")
    # Captions panel, two lines at most, semantic and distinct from UI.
    box(d,0,609,W,111,DEEP,DEEP,0)
    text(d,(47,635),"ANNOTATED WALKTHROUGH",12,MINT,"semibold")
    lines=linewrap(caption,1140,25,"semibold")
    for n,a in enumerate(lines):
        text(d,(46,659+n*29),a,25,WHITE,"semibold")
    # segment slate
    for j in range(len(DURATIONS)):
        xx=997+j*29
        box(d,xx,637,22,4,MINT if j<=i else "#3e544a",None,2)
    return im,d

def value_card(d,x,y,w,h,title,n,deet,accent=INK,fill=WHITE):
    box(d,x,y,w,h,fill)
    text(d,(x+19,y+17),title,18,MUT,"semibold")
    text(d,(x+18,y+41),n,46,accent,"semibold")
    text(d,(x+19,y+h-12),deet,14,MUT,"regular","ls")

def bar(d,x,y,w,h,v,maxv,fill=GREEN,progress=1):
    box(d,x,y,w,h,"#e0e5de",None,5)
    actual=max(0,min(1,v/maxv))*w*progress
    if actual>=1: d.rounded_rectangle((x,y,x+actual,y+h),5,fill=fill)

def scene(i,p):
    if i==0:
        im,d=base(i,"The coordination gap","Supplies are limited. Need isn't.","When donations are scarce, a first-come system can overlook critical requests.")
        # Editorial diagram: stock source, date-order bottleneck, recipients.
        box(d,45,217,295,335,WHITE)
        text(d,(70,244),"DONATIONS",15,GREEN,"semibold")
        icon_box(d,73,303,106); icon_box(d,180,329,78); icon_box(d,156,403,83)
        text(d,(70,521),"Limited stock",22,INK,"semibold","ls")
        box(d,482,265,290,218,"#eef1ec")
        text(d,(627,291),"ORDER OF ARRIVAL",14,MUT,"semibold","ma")
        for j,txt in enumerate(["Earlier request","Earlier request","Critical request"]):
            y=324+j*46
            box(d,504,y,246,37,WHITE)
            dot(d,518,y+18,5,ORANGE if j==2 else MUT)
            text(d,(534,y+18),txt,17,ORANGE if j==2 else INK,"semibold","lm")
        arrow(d,340,385,482,385,c="#91a592",w=3)
        arrow(d,772,385,911,385,c="#91a592",w=3)
        box(d,911,217,324,335,WHITE)
        text(d,(937,244),"COMMUNITY REQUESTS",15,GREEN,"semibold")
        for j,(label,col) in enumerate([("Youth program",MUT),("Outreach pantry",GOLD),("Temporary housing",ORANGE),("Family support",ORANGE)]):
            yy=290+j*49
            dot(d,943,yy+12,5,col)
            text(d,(958,yy+12),label,19,col,"semibold","lm")
        line(d,[(936,496),(1213,496)],LINE)
        text(d,(937,515),"Needs aren't interchangeable.",17,MUT,"semibold")
    elif i==1:
        im,d=base(i,"Set the constraints","Start with what's actually available.","SupplyRelay compares plans using the same stock, requests, vehicle zones and time windows.")
        labels=[("Available stock",STOCK,"Four essential item types"),("Requested units",Q["requested"],"10 fictional community requests"),("Active vehicles",len(S["vehicles"]),"4 local + 1 flexible"),("Cargo capacity",Q["totalCU"],"Illustrative cargo units (CU)")]
        for j,(label,value,detail) in enumerate(labels):
            value_card(d,46+j*301,218,286,133,label,round(value*p),detail,GREEN if j==0 else INK,LIGHT if j==0 else WHITE)
        box(d,46,370,580,203,WHITE)
        text(d,(68,382),"INVENTORY BY ITEM",15,GREEN,"semibold")
        for j,(k,v) in enumerate(S["inventory"].items()):
            y=419+j*34
            text(d,(68,y),D["ITEMS"][k]["label"],17,INK)
            bar(d,230,y+6,280,13,v,max(S["inventory"].values()),progress=p)
            text(d,(598,y+9),v,18,INK,"mono","rm")
        box(d,645,370,589,203,WHITE)
        text(d,(665,382),"CONSTRAINTS",15,GREEN,"semibold")
        for j,(num,txt) in enumerate([("01","Inventory cannot go negative"),("02","Vehicle must match zone and receive window"),("03","Cargo use cannot exceed vehicle capacity"),("04","Committed dispatches are reserved")]):
            y=419+j*34
            text(d,(665,y),num,16,GREEN,"mono")
            text(d,(711,y),txt,16,INK,"semibold")
    elif i in (2,3):
        priority=(i==3)
        title="Prioritize critical needs." if priority else "Measure the baseline first."
        cap="Urgency-aware assigns more critical units, but 21 fewer units overall. It makes the trade-off visible." if priority else "First-come-first-served assigns 160 units overall, including only 36 of 128 critical units."
        im,d=base(i,"Compare assignment policies",title,cap)
        # Parallel comparison with explicit denominator and same inputs.
        for j,(lab,metrics,is_selected) in enumerate([("First-come-first-served",F,not priority),("Urgency-aware",Q,priority)]):
            x=46+j*603
            box(d,x,220,585,300,LIGHT if is_selected else WHITE,"#a8c4a8" if is_selected else LINE,width=2 if is_selected else 1)
            text(d,(x+24,245),lab,23,INK,"semibold")
            if is_selected:pill(d,x+424,241,"SELECTED",MINT,GREEN)
            crit=metrics["criticalAllocated"]
            text(d,(x+22,291),f"{round(crit*p) if is_selected else crit}",64,GREEN if j else ORANGE,"semibold")
            text(d,(x+177,328),f"/ {Q['criticalRequested']} critical units",22,MUT,"semibold","lm")
            bar(d,x+25,373,535,19,crit,Q["criticalRequested"],GREEN if j else ORANGE,p if is_selected else 1)
            line(d,[(x+25,410),(x+560,410)],LINE)
            text(d,(x+25,428),f"{metrics['allocated']}",35,INK,"semibold")
            text(d,(x+150,451),f"total assigned / {Q['requested']} requested",18,MUT,"regular","lm")
            text(d,(x+25,490),f"Cargo used: {metrics['usedCU']} / {metrics['totalCU']} CU",17,MUT)
        text(d,(46,542),"Same inventory, demand and fleet.",20,INK,"semibold")
        if priority:
            pill(d,800,540,"+90 critical units",MINT,GREEN)
            pill(d,993,540,"−21 total units",OLT,ORANGE)
        else:
            text(d,(1228,554),"Ordering only by submission time",17,MUT,"regular","rm")
    elif i==4:
        im,d=base(i,"Inspect an allocation","Know why each unit was assigned.","The receipt shows the item, vehicle, cargo usage and reason—no unexplained assignment.")
        box(d,46,218,395,357,WHITE)
        text(d,(67,239),"North Family Support",25,INK,"semibold")
        pill(d,68,282,"CRITICAL",OLT,ORANGE)
        text(d,(183,296),"North  •  10:00–12:00",16,MUT,"regular","lm")
        text(d,(68,330),f"{round(34*p)} / 34",63,GREEN,"semibold")
        text(d,(68,403),"units assigned",19,MUT)
        bar(d,69,447,349,18,34,34,GREEN,p)
        text(d,(68,492),"Remaining unmet need",16,MUT,"semibold")
        text(d,(68,525),"0 units",30,GREEN,"semibold")
        box(d,460,218,774,357,WHITE)
        text(d,(484,239),"ALLOCATION RECEIPTS",15,GREEN,"semibold")
        text(d,(484,279),"Item",16,MUT,"semibold")
        text(d,(780,279),"Vehicle",16,MUT,"semibold")
        text(d,(1208,279),"Cargo",16,MUT,"semibold","ra")
        for j,r in enumerate(D["receipts"]):
            y=306+j*43
            line(d,[(484,y),(1211,y)],LINE)
            text(d,(484,y+21),f"{r['qty']} {D['ITEMS'][r['item']]['label'].lower()}",18,INK,"semibold","lm")
            veh=next(v["name"] for v in S["vehicles"] if v["id"]==r["vehicleId"])
            text(d,(780,y+21),veh,17,INK,"regular","lm")
            text(d,(1208,y+21),f"{r['cu']} CU",17,INK,"mono","rm")
        box(d,483,488,728,67,LIGHT,LIGHT,9)
        text(d,(497,499),"REASON",12,GREEN,"semibold")
        text(d,(497,523),"Critical need • compatible vehicle • shared time window • available stock",16,INK,"regular")
    elif i==5:
        im,d=base(i,"Commit and track","Turn the plan into a dispatch.","Lock the 34 assigned units for this request. Other allocations remain editable.")
        box(d,46,222,520,343,WHITE)
        text(d,(71,246),"CONFIRM DISPATCH",15,GREEN,"semibold")
        text(d,(71,289),f"{round(LOCK*p)} units",58,INK,"semibold")
        text(d,(71,366),"Across 4 allocation lines",23,MUT,"semibold")
        wrapped(d,71,411,"Committed quantities reserve stock and cargo capacity, even in a new plan.",462,20,MUT)
        box(d,72,506,468,39,GREEN,None,8)
        text(d,(306,525),"Confirm dispatch",18,WHITE,"semibold","mm")
        arrow(d,588,393,679,393)
        box(d,699,222,535,343,LIGHT,"#bed4ba",width=2)
        text(d,(724,247),"DISPATCH LOG",15,GREEN,"semibold")
        dot(d,740,302,13,GREEN)
        line(d,[(733,302),(738,307),(747,297)],WHITE,3)
        text(d,(765,302),"34 units locked",28,GREEN,"semibold","lm")
        for j,(label,val) in enumerate([("Dispatched locally",LOCK),("Confirmed delivered",0),("External notifications",0)]):
            yy=352+j*55
            line(d,[(724,yy),(1210,yy)],"#c3d8c1")
            text(d,(724,yy+27),label,20,INK,"regular","lm")
            text(d,(1210,yy+27),val,23,INK,"mono","rm")
    elif i==6:
        im,d=base(i,"What changes when a van goes offline?","Replan only what isn't locked.","South Van becomes unavailable. Critical assignments decrease, while the committed 34 units remain protected.")
        box(d,46,220,393,351,WHITE)
        text(d,(69,244),"FLEET AVAILABILITY",15,GREEN,"semibold")
        for j,v in enumerate(S["vehicles"]):
            y=289+j*51
            line(d,[(70,y-7),(417,y-7)],LINE)
            text(d,(70,y+13),v["name"],17,INK,"semibold","lm")
            if v["id"]=="v-south":
                pill(d,328,y,"OFFLINE",OLT,ORANGE)
            else:
                pill(d,328,y,"ACTIVE",LIGHT,GREEN)
        box(d,459,220,775,351,WHITE)
        text(d,(482,244),"CRITICAL UNITS ASSIGNED",15,GREEN,"semibold")
        for j,(label,v,clr) in enumerate([("Before outage",Q["criticalAllocated"],GREEN),("After outage",SH["criticalAllocated"],ORANGE)]):
            y=291+j*95
            text(d,(485,y),label,18,MUT,"semibold")
            text(d,(1208,y+8),f"{round(v*p) if j else v} / {Q['criticalRequested']}",32,clr,"semibold","rm")
            bar(d,485,y+39,722,18,v,Q["criticalRequested"],clr,p if j else 1)
        box(d,484,493,723,55,LIGHT,LIGHT,9)
        text(d,(501,520),f"{LOCK} committed units retained",22,GREEN,"semibold","lm")
        text(d,(1190,520),"LOCKED",15,GREEN,"semibold","rm")
    else:
        im,d=base(i,"Transparent by design","Plan clearly. Adapt responsibly.","A local, explainable workbench for neighborhood essentials drives. Explore the interactive demo.")
        box(d,46,222,745,348,DEEP,DEEP,16)
        icon_box(d,77,251,42,MINT)
        text(d,(134,275),"SupplyRelay",28,WHITE,"semibold","lm")
        text(d,(77,327),"A stronger plan is not",36,WHITE,"semibold")
        text(d,(77,378),"always more units.",36,WHITE,"semibold")
        text(d,(77,453),"It is a visible, defensible decision.",25,MINT,"semibold")
        text(d,(77,523),"Submit • Compare • Inspect • Commit • Replan",17,MINT)
        box(d,812,222,422,348,WHITE)
        text(d,(836,246),"LIMITATIONS",15,GREEN,"semibold")
        for j,t in enumerate(["Fictional scenario and inputs","Deterministic greedy planning","No route or optimality guarantee","Illustrative cargo units","Local dispatch status only"]):
            yy=295+j*48
            dot(d,842,yy+9,4,GREEN)
            text(d,(858,yy),t,18,INK,"semibold")
    return im

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--out",default=str(OUT))
    ap.add_argument("--preview-dir",help="Optional directory to render final stills only.")
    a=ap.parse_args()
    if a.preview_dir:
        out=Path(a.preview_dir);out.mkdir(parents=True,exist_ok=True)
        for i in range(len(DURATIONS)):scene(i,1).save(out/f"{i:02}.png")
        return
    out=Path(a.out); out.parent.mkdir(parents=True,exist_ok=True)
    cmd=["ffmpeg","-hide_banner","-loglevel","warning","-y","-f","rawvideo","-pix_fmt","rgb24","-s",f"{W}x{H}","-r",str(FPS),"-i","-","-an","-c:v","libx264","-preset","veryfast","-crf","21","-pix_fmt","yuv420p","-vf","fps=30","-movflags","+faststart",str(out)]
    enc=subprocess.Popen(cmd,stdin=subprocess.PIPE)
    prev=None
    try:
        for i,dur in enumerate(DURATIONS):
            last=scene(i,1)
            last_bytes=last.tobytes()
            for frame in range(dur*FPS):
                # One short data reveal per chapter, then hold for legibility.
                if frame>=14:
                    raw=last_bytes
                else:
                    p=min(1,(frame+1)/12)
                    p=1-(1-p)**3
                    img=scene(i,p)
                    if prev is not None and frame<5:
                        img=Image.blend(prev,img,(frame+1)/5)
                    raw=img.tobytes()
                enc.stdin.write(raw)
            prev=last
        enc.stdin.close()
        rc=enc.wait()
        if rc:raise SystemExit(rc)
    finally:
        if enc.poll() is None: enc.terminate()
    print(f"Rendered {TOTAL}s to {out} ({out.stat().st_size//1024} KiB)")

if __name__=="__main__":main()
