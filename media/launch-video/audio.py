import numpy as np, wave
SR=48000; D=22.0; N=int(SR*D); rng=np.random.default_rng(4)
L=np.zeros(N); R=np.zeros(N); wetL=np.zeros(N); wetR=np.zeros(N)
def add(x,t,g=1,pan=0,wet=0):
    i=int(round(t*SR)); n=min(len(x),N-i)
    if n<=0: return
    l=g*np.sqrt((1-pan)/2)*1.414; r=g*np.sqrt((1+pan)/2)*1.414
    L[i:i+n]+=x[:n]*l; R[i:i+n]+=x[:n]*r; wetL[i:i+n]+=x[:n]*l*wet; wetR[i:i+n]+=x[:n]*r*wet
T=lambda d:np.arange(int(d*SR))/SR
f=lambda m:440*2**((m-69)/12)
def lp(x,fc):  # smooth low-pass in the frequency domain
    X=np.fft.rfft(x); w=np.fft.rfftfreq(len(x),1/SR); return np.fft.irfft(X/(1+(w/fc)**4),len(x))
def hp(x,fc):
    X=np.fft.rfft(x); w=np.fft.rfftfreq(len(x),1/SR); return np.fft.irfft(X*(w/fc)**4/(1+(w/fc)**4),len(x))
def fade(x,a=.004,r=.03):
    n=int(a*SR); m=int(r*SR); x=x.copy(); x[:n]*=np.linspace(0,1,n); x[-m:]*=np.linspace(1,0,m); return x
def kick():
    t=T(.32); return fade(np.sin(2*np.pi*(48*t+ (110/28)*(1-np.exp(-28*t))))*np.exp(-9*t),.002)
def hat(d=.05): return fade(hp(rng.normal(size=int(.12*SR)),7500)*np.exp(-T(.12)/d*2),.001)
def clap():
    x=rng.normal(size=int(.2*SR)); return fade(lp(hp(x,900),5200)*np.exp(-T(.2)*22),.002)
def pluck(m,d=.5):
    t=T(d); w=f(m); return fade((np.sin(2*np.pi*w*t)+.35*np.sin(4*np.pi*w*t)*np.exp(-9*t)+.12*np.sin(6*np.pi*w*t)*np.exp(-16*t))*np.exp(-6*t))
def bass(m,d):
    t=T(d); w=f(m); return fade(np.tanh(1.5*(np.sin(2*np.pi*w*t)+.25*np.sin(4*np.pi*w*t)))*np.exp(-1.6*t),.006,.05)
def pad(ms,d):
    t=T(d); x=sum(np.sin(2*np.pi*f(m)*(1+e)*t+m)+.2*np.sin(4*np.pi*f(m)*t) for m in ms for e in(-.0015,.0015)); return fade(x/len(ms),.25,.35)
B=.5
# D major: D  Bm  G  A, two seconds each; hook is sparse, groove starts at 3.0 with the "5 places" cut
ch=[([62,66,69],38),([59,62,66],35),([55,59,62],31),([57,61,64],33)]
def chord(t): return ch[int(t//2)%4] if t<19 else ch[0]
for k in range(10): add(pad(ch[k%4][0],2.2),k*2,.085,0,.5) if k*2<19 else None
add(pad(ch[0][0],3.0),19,.10,0,.5)
beat=np.arange(0,38)*B
duck=np.ones(N)
for t in beat:
    if t>=3 or t==1.0: add(kick(),t,.50)
    if t>=3 and int(round(t/B))%2==1: add(clap(),t,.10,0,.3)
    if t>=3 or t>=1: add(hat(),t+B/2,.07,.25)
    if t>=8.5: add(hat(.025),t+B/4,.03,-.3); add(hat(.025),t+3*B/4,.03,-.3)
    root=chord(t)[1]
    if t>=3: add(bass(root,.3),t,.20); add(bass(root+(12 if int(round(t/B))%4==3 else 0),.18),t+B/2,.15)
pat=[0,1,2,1,0,2,1,2]
for i in range(int(19/(B/2))):
    t=i*B/2
    if t<1 and i%2: continue
    c=chord(t)[0]; add(pluck(c[pat[i%8]]+12,.45),t,.085 if t>=3 else .06,.35*(-1)**i,.55)
# ---- effects, same key, on the grid
def whoosh(d=.45):
    x=lp(hp(rng.normal(size=int(d*SR)),500),3200); return x*np.sin(np.pi*np.linspace(0,1,len(x)))**2
def click(p=0): t=T(.05); return fade(lp(rng.normal(size=len(t)),2600+p)*np.exp(-t*110),.001,.01)
for t in(3,6.5,15.5,19): add(whoosh(),t-.3,.07,0,.3)
add(pluck(74,.6),1.0,.12,0,.6)
for i,m in enumerate([62,66,69,74,78]): add(pluck(m+12,.4),3.5+i*.25,.075,(i-2)*.2,.5)
for t in(7,7.5,8): add(click(),t,.35); 
for i,m in enumerate([74,78,81]): add(pluck(m,.8),8.5+i*.125,.10,(i-1)*.3,.7)
for t in(11.5,13.5): add(click(600),t,.32)
for i in range(15): add(click(900),12+i*.08,.09*(.8+.4*rng.random()),.1)
for i,m in enumerate([78,81,86]): add(pluck(m,.9),14.0+i*.125,.10,(i-1)*.3,.7)
for i,m in enumerate([69,74]): add(pluck(m+12,.6),16.5+i*.125,.09,0,.6)
for i,m in enumerate([50,62,66,69,74,78]): add(pluck(m,2.6)*1.0,19+i*.02,.13,(i-2.5)*.15,.7)
add(kick(),19,.55); add(bass(38,2.2),19,.24)
for i,m in enumerate([81,86]): add(pluck(m,1.4),20+i*.25,.06,.2,.8)
# room: short exponential noise tail
ir_n=int(1.3*SR); e=np.exp(-np.arange(ir_n)/SR*4.5)
def conv(x):
    ir=lp(rng.normal(size=ir_n)*e,5000); ir/=np.sqrt((ir**2).sum()); n=N+ir_n; return np.fft.irfft(np.fft.rfft(x,n)*np.fft.rfft(ir,n),n)[:N]
L+=.45*conv(wetL); R+=.45*conv(wetR)
m=np.stack([L,R],1); m=np.tanh(m*1.25); m*=.80/np.abs(m).max()
n=int(1.0*SR); m[-n:]*=(np.linspace(1,0,n)**1.5)[:,None]
w=wave.open('audio.wav','wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((m*32767).astype('<i2').tobytes()); w.close()
