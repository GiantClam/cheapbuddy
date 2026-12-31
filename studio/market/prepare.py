"""Build a market-only copy of the pinned gateway, leaving the vendor tree read-only."""
import shutil
from pathlib import Path
from sys import argv

here = Path(__file__).resolve().parent
root = here.parents[1]
src = root / 'studio/fari/services/gateway'
mode = argv[1]
assert mode in ('original', 'runtime')
dst = root / '.local/market' / mode
shutil.copytree(src, dst, dirs_exist_ok=True, ignore=shutil.ignore_patterns('bin', 'node_modules'))

# The independent template video system is outside this executable. Don't ship
# or fetch media to satisfy its go:embed directives. It has no registered routes.
p = dst/'internal/replicationassets/assets.go'
s = p.read_text().replace('"encoding/json"', '').replace('"io/fs"', '')
s = s[:s.index('//go:embed')] + '''
var cinema []byte
var soundtracks embed.FS
var soundtrackCatalog = map[string]int{}
''' + s[s.index('type Soundtrack struct'):]
p.write_text(s)
if mode == 'runtime':
    target = dst / 'cmd/cheapbuddy-market'
    target.mkdir(parents=True,exist_ok=True)
    for path in here.glob('*.go'):
        shutil.copy2(path,target/path.name)
    import re
    router=(src/'internal/router/router.go').read_text()
    paths = re.findall(r'\b(public|api|studioSkills|adminSkills)\.(GET|POST|PATCH|PUT)\("([^"]+)", skillMarket\.(\w+)\)', router)
    paths.sort(key=lambda item:['public','studioSkills','api','adminSkills'].index(item[0]))
    assert len(paths)==31
    with (target/'routes.go').open('w') as out:
        out.write('''package main
import (
 "github.com/MedrixAI/farivideo/gateway/internal/handler"
 "github.com/gin-gonic/gin"
)
func register(public,api,studioSkills,adminSkills *gin.RouterGroup,h *handler.SkillMarketplaceHandler,a application){
''')
        for i,(group,method,route,name) in enumerate(paths,1):
            call = 'a.delivery' if name=='StudioMarkFirstDelivered' else 'h.'+name
            out.write(f' {group}.{method}("{route}",{call}) // K{i:02d}\n')
        out.write('}\n')
    # Same deterministic mock moderator as the upstream local integration test.
    test=(src/'internal/handler/skill_marketplace_test.go').read_text()
    mock=test[test.index('type mockAliyunSkillSafetyProvider'):test.index('func TestAliyunContentSafety')]
    (dst/'internal/handler/cheapbuddy_local.go').write_text('''package handler
import (
 "context"
 "strings"
 "github.com/MedrixAI/farivideo/gateway/internal/ai"
 "gorm.io/gorm"
)
func NewCheapbuddyLocalMarket(db *gorm.DB)*SkillMarketplaceHandler {return NewSkillMarketplaceHandler(db, NewCheapbuddySafety(db))}
func NewCheapbuddySafety(db *gorm.DB)*ImageSafetyGate {
 return &ImageSafetyGate{enabled:true,db:db,provider:&localSkillSafetyProvider{blockKeyword:"contraband_violation",blockMedia:"unsafe-cover"}}
}
'''+mock.replace('mockAliyunSkillSafetyProvider','localSkillSafetyProvider'))
    from adapt import adapt
    adapt(dst)

    # Only installed local static presets qualify. Convert the simulated check's
    # input to a non-routable HTTPS identifier, keeping the renderable local
    # URL in the draft. No user-supplied HTTP media or previews are exempt.
    covers = root / 'studio/fari/services/web/public/fari/studio/skills'
    if not covers.is_dir():
        covers = root / '.local/entry-assets/services/web/public/fari/studio/skills'
    allowed = set(p.name for p in covers.glob('cover-*.webp') if re.fullmatch(r'cover-[a-z0-9-]+\.webp',p.name))
    assert 'cover-drama.webp' in allowed
    table = ''.join(f'"http://127.0.0.1:4780/fari/studio/skills/{name}":"https://market.invalid/{name}",\n' for name in sorted(allowed))
    with (dst/'internal/handler/cheapbuddy_local.go').open('a') as out:
        out.write('\nvar localPresetChecks = map[string]string{\n'+table+'}\n')
    gate = dst/'internal/handler/skill_marketplace_handler.go'
    s = gate.read_text()
    anchor='cleaned := strings.TrimSpace(rawURL)'
    assert s.count(anchor)==1
    gate.write_text(s.replace(anchor,anchor+'\n if canonical, ok:=localPresetChecks[cleaned]; ok && fieldName=="cover_url" {cleaned=canonical}'))

    # Run the original Studio decision engine and audit tables locally, replacing
    # only remote provider calls and object-store staging with a byte fixture.
    with (dst/'internal/handler/cheapbuddy_local.go').open('a') as out:
        out.write(r'''
func (m *localSkillSafetyProvider) CheckUploaded(ctx context.Context, mediaURL string, data []byte)(ai.ImageSafetyResult,error){
    return m.Check(ctx, string(data))
}
func (m *localSkillSafetyProvider) CheckStudioOutputImage(ctx context.Context, mediaURL string, data []byte)(ai.ImageSafetyResult,error){
    return m.CheckUploaded(ctx,mediaURL,data)
}
func (m *localSkillSafetyProvider) CheckStudioDocument(ctx context.Context, content string, output bool)(ai.ImageSafetyResult,error){
    return m.CheckStudio(ctx,content,false,output)
}
''')
    path=dst/'internal/handler/studio_safety.go'
    s=path.read_text()
    def restrict(old,new):
        global s
        assert s.count(old)==1,old[:60]
        s=s.replace(old,new)
    # The local provider never downloads a link, even during testing.
    restrict('if uploads == nil || g.s3 == nil {','''if _,local := provider.(*localSkillSafetyProvider);local {
                    if document{return provider.CheckStudioDocument(callCtx,string(body),output)}
                    if _,_,_,_,e:=ai.NormalizeUploadedImage(body);e!=nil{return ai.ImageSafetyResult{},e}
                    if output{return provider.CheckStudioOutputImage(callCtx,"",body)}
                    return provider.CheckUploaded(callCtx,"",body)
                }
                if uploads == nil || g.s3 == nil {''')
    restrict('g.submitStudioMedia(c, uploads, userID, stage, kind)','''if _,local:=provider.(*localSkillSafetyProvider);!local{
                studioUnavailable(c);return
            }
            payload,readErr:=io.ReadAll(http.MaxBytesReader(c.Writer,c.Request.Body,140*1024*1024))
            if readErr!=nil||len(payload)==0{studioUnavailable(c);return}
            mime:=http.DetectContentType(payload)
            if !(strings.HasPrefix(mime,kind+"/") || strings.HasPrefix(mime,"video/webm")||strings.HasPrefix(mime,"application/ogg")||
                (len(payload)>12 && string(payload[4:8])=="ftyp")||bytes.HasPrefix(payload,[]byte("fLaC"))||bytes.HasPrefix(payload,[]byte("ID3"))){
                 c.JSON(422,gin.H{"code":"STUDIO_SAFETY_MEDIA_INVALID"});return
            }
            started:=time.Now()
            result,err:=provider.CheckUploaded(ctx,"",payload)
            if err!=nil{studioUnavailable(c);return}
            status:="passed"
            if len(result.Categories)>0{status="blocked"}
            entry:=studioSafetyAudit(userID,stage,kind,status,started,result)
            if e:=g.db.WithContext(ctx).Create(entry).Error;e!=nil{studioUnavailable(c);return}
            if status=="blocked"{c.JSON(422,gin.H{"code":"STUDIO_CONTENT_BLOCKED","categories":result.Categories,"stage":stage,"modality":kind,"feedback_id":entry.ImageHash});return}
            c.Status(204)''')
    # Cached denials must still have a distinct traceable feedback reference.
    start=s.index('if decisionObj.Action == "block" {')
    end=s.index('\n\t\t}',start)
    restrict(s[start:end],'''if decisionObj.Action == "block" {
                record:=studioSafetyAudit(userID,stage,kind,"blocked",started,decisionObj.Result)
                if e:=g.db.WithContext(ctx).Create(record).Error;e!=nil{studioUnavailable(c);return}
                c.JSON(422,gin.H{"code":"STUDIO_CONTENT_BLOCKED","categories":decisionObj.Categories,
                   "feedback_id":record.ImageHash,"stage":stage,"modality":kind,"rewritable":decisionObj.Rewritable})
                return
            }
''' )
    path.write_text(s)

    local=dst/'internal/handler/cheapbuddy_local.go'
    original=local.read_text()
    anchor='if m.blockKeyword != ""'
    assert original.count(anchor)==1
    # Local-only test markers provide deterministic refusal and service timeout.
    local.write_text(original.replace(anchor,'''if strings.Contains(text,"cb_local_safety_timeout"){return ai.ImageSafetyResult{},context.DeadlineExceeded}
    if strings.Contains(text,"cb_local_copyright_rewrite") && !strings.Contains(text,m.blockKeyword){
        return ai.ImageSafetyResult{Categories:[]string{"copyright"},RequestIDs:[]string{"local-policy-review"}},nil
    }
    if m.blockKeyword != ""'''))
