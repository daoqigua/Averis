"""Small plotting layout helpers; never modify data or coordinate limits."""
def explicit_log_ticks(ax,values):
    from matplotlib.ticker import FixedLocator,FixedFormatter,NullLocator
    ax.xaxis.set_major_locator(FixedLocator(values));ax.xaxis.set_major_formatter(FixedFormatter([str(int(v)) if float(v).is_integer() else str(v) for v in values]));ax.xaxis.set_minor_locator(NullLocator())

def stage_labels(ax,labels):
    # Labels outside data coordinates cannot collide with the log-axis exponent.
    return [ax.text(x,1.04,text,transform=ax.transAxes,ha='center',va='bottom',fontsize=9,clip_on=False) for x,text in labels]

def separate_category_labels(ax,labels):
    ax.set_xticks(range(len(labels)));ax.set_xticklabels(labels,rotation=22,ha='right',rotation_mode='anchor')

def layout_report(fig):
    fig.canvas.draw();renderer=fig.canvas.get_renderer();issues=[]
    for i,ax in enumerate(fig.axes):
        ticks=[t for t in ax.get_xticklabels() if t.get_visible() and t.get_text()]
        for a,b in zip(ticks,ticks[1:]):
            if a.get_window_extent(renderer).overlaps(b.get_window_extent(renderer)):issues.append({'axes':i,'kind':'adjacent_x_tick_overlap','labels':[a.get_text(),b.get_text()]})
        texts=[t for t in ax.texts if t.get_visible() and t.get_text()]
        for j,a in enumerate(texts):
            for b in texts[j+1:]:
                if a.get_window_extent(renderer).overlaps(b.get_window_extent(renderer)):issues.append({'axes':i,'kind':'annotation_overlap','labels':[a.get_text(),b.get_text()]})
    return {'status':'REVIEW_REQUIRED' if issues else 'NO_DETECTED_OVERLAP','issues':issues,'scope':'adjacent ticks and annotations only; requires visual review'}
