"""Check current model-template orders without counting historical fixture runs."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path


def validate(root: Path) -> dict:
    studio = root / 'studio'
    base = studio / 'models34'
    source = root.parent / 'studio/fari/services/web/toonflow/deploy/motion'

    def read(path):
        return json.loads(path.read_text(encoding='utf-8'))

    def digest(path):
        return sha256(path.read_bytes()).hexdigest()

    def keyed(items):
        result = {item['code']: item for item in items}
        assert len(result) == len(items), 'duplicate template record'
        return result

    matrix = read(base / 'matrix.json')
    assert matrix['catalogSHA256'] == digest(source / 'templates.json')
    original = read(source / 'templates.json')
    expected = {f'T{i}': 'motion.' + t['id'] for i, t in enumerate(original, 100) if t['engine'] == 'model'}
    stages = keyed([r for r in read(studio / 'template-stage.json') if r['engine'] == 'model'])
    rows = keyed(matrix['rows'])
    options = keyed(read(base / 'blocked.json'))
    orders = keyed(read(base / 'ledger.json'))
    inactive = {'T545', 'T546', 'T547', 'T549', 'T575', 'T576', 'T577', 'T578'}
    assert len(expected) == 34 and rows.keys() == options.keys() == expected.keys() == stages.keys()
    assert orders.keys() == expected.keys() - inactive
    totals = Counter()
    files = set()
    for code, tool in expected.items():
        row, stage = rows[code], stages[code]
        current = base / code
        plan = read(current / 'plan.json')
        assert row['id'] == plan['id'] == stage['id'] == options[code]['id'] == tool, code
        assert stage['prepared'] and not stage['delivered'] and plan['code'] == code, code
        assert plan['engine'] == 'model' and plan['phase'] == 'in_production', code
        assert plan['stages'] == ['awaiting_topic', 'ready_to_prepare', 'in_production'], code
        assert plan['otherOwnerDenied'] and plan['wrongStyleRejected'] and plan['codeRenderDisabled'], code
        assert plan['docs'] == stage['documents'] and plan['localePrompts'] == stage['prompts'], code
        assert plan['briefSHA256'] == digest(current / 'MOTION.md'), code
        assert row['guide'] == original[int(code[1:]) - 100]['guide'], code
        assert row['guideSHA256'] == digest(source / row['guide']), code
        assert row['guideSHA256'] in {item['sha256'] for item in plan['docs']}, code
        assert row['docs'] == len(plan['docs']) and len(set(plan['localePrompts'])) == 2, code
        assert row['localOnly'] and not row['deliveredFilm'] and not plan['deliveredFilm'], code
        assert all(plan[k] == row[k] for k in ('step', 'reason', 'reference', 'models')), code
        step = 'disabled' if code in inactive else 'product-image' if code == 'T548' else 'visual'
        assert row['step'] == step, code
        assert row['projectInputs'] == len(plan['inputDigests']) == int(row['reference'] not in ('none', 'optional')), code
        totals.update(templates=1, reopenedProjects=1, documents=row['docs'], localizedPrompts=2,
                      projectInputs=row['projectInputs'])
        denied = read(current / 'denied.json')
        reasons = ['TEMPLATE_STEP_DISABLED'] * 2 if code in inactive else ['TEMPLATE_MODEL_UNAVAILABLE']
        if row['projectInputs']:
            reasons.append({'T105': 'TEMPLATE_OPENING_FRAME_REQUIRED',
                            'T106': 'TEMPLATE_STYLE_REFERENCE_REQUIRED'}.get(code, 'TEMPLATE_REFERENCE_REQUIRED'))
        assert row['refusals'] == len(denied) == 4 * len(reasons), code
        for preview in (True, False):
            for followup in (True, False):
                rejected = [x for x in denied if x['preview'] is preview and x['followup'] is followup]
                assert [x['reason'] for x in rejected] == reasons and all(x['status'] == 422 for x in rejected), code
        blocked = options[code]['blocked']
        assert row['unsupportedOptions'] == len(blocked) > 0, code
        assert all(item['reason'] in ('MEDIA_MODEL_UNAVAILABLE', 'MEDIA_OPTION_UNAVAILABLE') for item in blocked), code
        totals.update(refusals=len(denied), unsupportedOptions=len(blocked))
        if code in inactive:
            assert not (row['media'] or row['receipt'] or row['models'] or plan['request']), code
            assert not any((current / f).exists() for f in ('ledger.json', 'result.json', 'visual.mp4', 'product.png')), code
            totals['disabled'] += 1
            continue
        order = orders[code]
        result = read(current / 'result.json')
        visual = step == 'visual'
        units = 6 if visual else 1
        assert order == read(current / 'ledger.json') and order['source'] == 'template' and order['tool'] == tool, code
        assert order['status'] == 'succeeded' and order['billing'] == 'settled', code
        assert order['model'] == row['testModel'] == result['model'] and order['model'] in row['models'], code
        assert row['models'] == (['MiniMax-H3'] if visual else ['gpt-image-2.5', 'gpt-image-2.6']), code
        assert order['endpoint'] == ('/v1/videos' if visual else '/v1/images/edits'), code
        assert order['quota'] == order['deliveredQuota'] == order['unitCount'] == units, code
        assert result['receipt'] == dict(status='settled', charged=units, reserved=units), code
        assert order['localOnly'] and order['continuedTurn'] and order['bridgeReopened'] and order['unchangedReceipt'], code
        assert order['failures'] == dict(revoked='MEDIA_MODEL_UNAVAILABLE', unpriced='QUOTE_UNAVAILABLE'), code
        assert result['id'] == tool and result['code'] == code and result['localFixtureOnly'], code
        assert result['foreignDenied'] and result['replaySameTask'] and result['references'] == row['projectInputs'], code
        assert ('output:video' if visual else 'output:image') in result['reviewed'], code
        media = row['media']
        name = 'visual.mp4' if visual else 'product.png'
        assert media['file'] == f'{code}/{name}' and media['frames'] > 0 and not media['audioTracks'], code
        assert media['codec'] == ('h264' if visual else 'png') and media['seconds'] == (6 if visual else 0), code
        checksum = digest(current / name)
        assert checksum == media['sha256'] == order['fileDigest'] == order['restoredDigest'] == result['digest'], code
        files.add(checksum)
        totals['visual' if visual else 'productImage'] += 1
        totals.update(restoredReceipts=1, revoked=1, missingQuote=1, decodedSteps=1)
    totals.update(completedFilms=0, realProviderCalls=0)
    assert len(files) == len(orders) == 26 and dict(totals) == matrix['summary']
    assert totals['refusals'] == 244 and totals['unsupportedOptions'] == 95
    return dict(modelTemplates=len(rows), templateSteps=len(orders), templateVisualSteps=totals['visual'],
                templateProductEdits=totals['productImage'], templateDisabled=totals['disabled'],
                templateRefusals=totals['refusals'], templateUnsupportedOptions=totals['unsupportedOptions'],
                templateRevoked=totals['revoked'], templateMissingQuotes=totals['missingQuote'],
                templateRecovered=totals['restoredReceipts'], modelFilms=totals['completedFilms'],
                templateProviderCalls=totals['realProviderCalls'])
