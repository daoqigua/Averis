"""Generate checks from saved numerical evidence, never from solver-authored PASS tags."""
import json,hashlib,math
from pathlib import Path
import numpy as np

CERTIFICATE_FIELDS = {
    'optimization': ('x', 'c', 'A', 'b'),
    'prediction': ('actual', 'predicted'),
    'evaluation': ('normalizedMatrix', 'weights', 'scores'),
    'statistics': ('sample',),
    'simulation': ('state', 'lower', 'upper'),
}


def certificate_readiness(evidence):
    """Evidence files are only turned into checks when they carry a complete certificate."""
    kind = evidence.get('kind') if isinstance(evidence, dict) else None
    required = CERTIFICATE_FIELDS.get(kind)
    if not required:
        return False, 'unsupported_evidence_kind:' + str(kind)
    for key in required:
        if key not in evidence:
            return False, 'missing_field:' + key
        try:
            arr = np.asarray(evidence[key], float)
        except Exception:
            return False, 'non_numeric_field:' + key
        if not arr.size or not np.isfinite(arr).all():
            return False, 'empty_or_nonfinite:' + key
    return True, ''


def generate(root, files, diagnostics=None):
    from modeling_checks import source_path
    cases=[]
    for rel in files:
        try:
            p=source_path(root,rel);raw=p.read_bytes();d=json.loads(raw);kind=d.get('kind')
            ready, reason = certificate_readiness(d)
            if not ready:
                if diagnostics is not None:
                    diagnostics.append({'source': str(rel), 'reason': reason})
                continue
            cases.append({'id':str(rel),'type':'recomputed_artifact','evidence':d,'provenance':{'source':rel,'sha256':hashlib.sha256(raw).hexdigest()},'absoluteTolerance':d.get('absoluteTolerance',1e-6)})
        except Exception as e:
            if diagnostics is not None:
                diagnostics.append({'source': str(rel), 'reason': type(e).__name__ + ': ' + str(e)})
    return cases

def validate(case):
    from modeling_checks import aggregate
    results=[];d=case.get('evidence',{});tol=float(case.get('absoluteTolerance',1e-6))
    if not math.isfinite(tol) or tol<0:raise ValueError('invalid_tolerance')
    def check(name,ok,actual=None,expected=None):
        results.append({'id':name,'status':'PASS' if ok else 'FAIL','checks':[name],'errors':[] if ok else [name+'_mismatch'],'details':{'actual':actual,'expected':expected,'absoluteTolerance':tol}})
    def array(key):
        a=np.asarray(d[key],float)
        if not a.size or not np.isfinite(a).all():raise ValueError('empty_nonfinite:'+key)
        return a
    kind=d.get('kind')
    if case.get('loadError'):raise ValueError(case['loadError'])
    if kind=='optimization':
        x=array('x');c=array('c');A=array('A');b=array('b')
        if x.ndim!=1 or c.shape!=x.shape or A.ndim!=2 or A.shape!=(len(b),len(x)):raise ValueError('optimization_shapes')
        obj=float(c@x);check('objective_recomputed',abs(obj-float(d['objective']))<=tol,obj,d['objective'])
        residual=A@x-b;check('inequality_constraints',bool(np.all(residual<=tol)),residual.tolist(),'A*x<=b')
        for key,sense in [('lower',1),('upper',-1)]:
            if key in d:check(key+'_bounds',bool(np.all(sense*(x-array(key))>=-tol)),x.tolist(),d[key])
        if 'integerIndices' in d:check('integrality',all(abs(x[i]-round(x[i]))<=tol for i in d['integerIndices']))
        if d.get('solverStatus') in ('infeasible','unbounded','failed'):check('solver_state',False,d['solverStatus'],'usable solution')
    elif kind=='prediction':
        actual=array('actual');pred=array('predicted')
        if actual.shape!=pred.shape:raise ValueError('prediction_shapes')
        metrics={'rmse':float(np.sqrt(np.mean((actual-pred)**2))),'mae':float(np.mean(abs(actual-pred)))}
        for name,val in metrics.items():
            if name in d.get('metrics',{}):check(name,abs(val-float(d['metrics'][name]))<=tol,val,d['metrics'][name])
        if 'trainIds' in d and 'testIds' in d:check('split_disjoint',not(set(d['trainIds'])&set(d['testIds'])))
        if d.get('timeSeries'):check('time_order',max(d['trainTimes'])<min(d['testTimes']))
    elif kind=='evaluation':
        X=array('normalizedMatrix');w=array('weights');scores=array('scores')
        if X.ndim!=2 or X.shape[1]!=len(w) or scores.shape!=(X.shape[0],):raise ValueError('evaluation_shapes')
        check('weight_nonnegative',bool(np.all(w>=0)));check('weight_normalization',abs(float(w.sum())-1)<=tol,float(w.sum()),1)
        recomputed=X@w;check('weighted_scores',bool(np.allclose(recomputed,scores,atol=tol,rtol=0)),recomputed.tolist(),scores.tolist())
        if 'ranking' in d:
            rank=list(map(int,np.argsort(-recomputed,kind='stable')));check('ranking',rank==d['ranking'],rank,d['ranking'])
    elif kind=='statistics':
        from scipy import stats
        a=array('sample')
        if a.ndim!=1 or len(a)<2:raise ValueError('sample_size')
        expected={'mean':float(a.mean()),'variance':float(a.var(ddof=1))}
        if 'nullMean' in d:
            t,p=stats.ttest_1samp(a,float(d['nullMean']));expected.update(statistic=float(t),pValue=float(p))
        for k,val in expected.items():
            if k in d.get('reported',{}):check(k,math.isfinite(val) and abs(val-float(d['reported'][k]))<=tol,val,d['reported'][k])
    elif kind=='simulation':
        a=array('state');lo=array('lower');hi=array('upper')
        check('boundary_conditions',bool(np.all((a>=lo-tol)&(a<=hi+tol))))
        if 'initial' in d:check('initial_condition',bool(np.allclose(a[0],array('initial'),atol=tol,rtol=0)))
    out=aggregate(results,['insufficient_evidence:'+str(kind)] if not results else [])
    identifier = case.get('id') if isinstance(case.get('id'), str) and case.get('id').strip() else case.get('caseId', '')
    return dict(id=identifier,type='recomputed_artifact',status=out['status'],checks=[r['id'] for r in results],errors=out['errors'],details={'properties':results,'provenance':case.get('provenance'),'scope':'declared mathematical properties only; no proof of model suitability or global optimality'})
