import {copyFileSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

// Applied only after the upstream Fari overlay. Keep original source trees untouched.
export function installRetention(runtime) {
  const dir=join(runtime,'apps/server/src/routes/workspaces')
  const path=join(dir,'fariStudioModes.ts')
  let code=readFileSync(path,'utf8')
  const install=()=>copyFileSync(new URL('retention.ts',import.meta.url),join(dir,'cbRetention.ts'))
  if(code.includes('from "./cbRetention"')) return install()
  function change(before,after) {
    if(code.split(before).length!==2)throw Error('Unknown Fari session route: '+before.slice(0,65))
    code=code.replace(before,()=>after)
  }
  change('import { planSessionCascade, removeStagedDeletion, stageSessionDeletion, type CascadeRows } from "./fariSessionDeletion";',
    'import { planSessionCascade, type CascadeRows } from "./fariSessionDeletion";\nimport { recoverDeletions, removable, deleteConversation } from "./cbRetention";')
  change('  return storage = database;', '  recoverDeletions(database);\n  return storage = database;')
  change('  const { item } = await project(req, String(req.query.projectId));\n  const plan = planSessionCascade(cascadeRows(item.id), String(req.query.session));',
    '  const { item, cwd } = await project(req, String(req.query.projectId));\n  const plan = planSessionCascade(cascadeRows(item.id), String(req.query.session));\n  const extras = removable(db(), item.id, cwd, String(req.query.session), plan);')
  change('media: plan.mediaDirs.length, active: plan.activeFilm', 'media: extras.filter(f => f.startsWith("assets/") && !plan.assemblyPaths.includes(f)).length, active: plan.activeFilm')
  change('  const releaseFiles = u.workspaceFile.lockWorkspaceFiles([sessionPath]);\n  try {\n    const locked = planSessionCascade',
    [
      '  const root = await u.workspace.getWorkspaceRoot(req);',
      '  const { listSharedAutomations } = await import("@/agent/runtime/fariSharedAutomationRuntime");',
      '  const releaseFiles = u.workspaceFile.lockWorkspaceFiles([cwd]);',
      '  try {',
      '    if (process.env.FARI_STUDIO_AUTOMATIONS === "1" && listSharedAutomations(cwd).some(task => task.sessionFile === sessionFile))',
      '      fail(409, "An automation uses this conversation. Reassign or remove it first.");',
      '    const locked = planSessionCascade',
    ].join('\n'))
  change('    db().transaction(() => {\n      if (!keepAssets && locked.filmIds.length) {',
    '    const extras = keepAssets ? [] : removable(db(), item.id, cwd, sessionFile, locked);\n    deleteConversation(db(), root, cwd, sessionFile, extras, () => {\n      if (!keepAssets && locked.filmIds.length) {')
  const start=code.indexOf('    })();\n    const root = await u.workspace.getWorkspaceRoot(req);\n    const staged = keepAssets')
  const end=code.indexOf('    res.json(success({ runs: keepAssets ? 0',start)
  if(start<0||end<0||end-start>900)throw Error('Unknown Fari staging block')
  code=code.slice(0,start)+'    });\n'+code.slice(end)
  change('media: keepAssets ? 0 : locked.mediaDirs.length, keptAssets: keepAssets',
    'media: extras.filter(f => f.startsWith("assets/") && !locked.assemblyPaths.includes(f)).length, keptAssets: keepAssets')
  install()
  writeFileSync(path,code)
}
