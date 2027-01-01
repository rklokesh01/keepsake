import random,math
from PIL import Image,ImageDraw,ImageFilter
random.seed(4)
P=[['#e9e4d8','#d8452e','#1d3a8a','#f0b429'],['#0f2e2a','#8fd3b6','#f6efe0','#e2725b'],['#f5c6d6','#3b1c6b','#ff6b35','#fff3d6'],['#dfe7ef','#20262e','#7c98b3','#f2ff49'],['#2b2118','#c9a66b','#f3ead7','#6a8d73']]
N=["Folded paper study","Station signage","Coastal survey, sheet 4","Ceramic test glaze","Poster for a jazz night","Window grid","Desert observatory","Type specimen, condensed","Checkout flow shot","Map of the tide","Stacked chairs","Night market","Onboarding shot","Linen swatch","Concrete stair","Album sleeve idea","Weather dashboard","Botanical plate","Ticket stub","Arcade carpet"]
for i,nm in enumerate(N):
    c=P[i%5];w,h=random.choice([(1200,900),(900,1200),(1000,1000),(2400,1500),(800,1300)])
    im=Image.new('RGB',(w,h),c[0]);d=ImageDraw.Draw(im);k=i%6;s=min(w,h)
    if k==0:
        for a in range(7): d.polygon([(w*a/7,0),(w*(a+1)/7,0),(w*random.random(),h)],fill=c[1+a%3])
    elif k==1:
        for a in range(9,0,-1): r=s*a/18; d.ellipse((w/2-r,h/2-r,w/2+r,h/2+r),fill=c[a%4])
    elif k==2:
        for y in range(0,h,s//12):
            d.line([(x,y+40*math.sin(x/90+y/60+i)) for x in range(0,w+20,10)],fill=c[1+(y//(s//12))%3],width=s//40)
    elif k==3:
        g=s//5
        for x in range(0,w,g):
            for y in range(0,h,g): random.choice([d.rectangle,d.ellipse])((x,y,x+g-8,y+g-8),fill=random.choice(c[1:]))
    elif k==4:
        for a in range(6): x=w*(.08+a*.15); d.rectangle((x,h*random.uniform(.1,.7),x+w*.1,h*.92),fill=c[1+a%3])
    else:
        d.pieslice((w*.1,h*.2,w*.9,h*1.1),180,360,fill=c[1]);d.rectangle((0,h*.65,w,h),fill=c[2]);d.ellipse((w*.6,h*.1,w*.8,h*.1+w*.2),fill=c[3])
    im.save(f'img/{nm}.png')
