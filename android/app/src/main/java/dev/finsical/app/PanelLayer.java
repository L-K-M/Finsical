package dev.finsical.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.view.DragEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * The layer above the tank that holds the web app's window.open windows
 * (Preferences, Tank Overview, Tank Stats, Import Add-ons) as panels.
 *
 * <p>WebView's onCreateWindow does not say what a new window will load, so
 * every child starts pending: attached but invisible, so it can load. Its
 * first navigation decides (see MainActivity): an app page shows it as a
 * panel; an external link goes to the browser and the child is discarded.
 *
 * <p>Each panel is centered at its page's macOS window size, clamped to the
 * layer. Touches outside every panel fall through to the tank, which stays
 * interactive; touching a panel brings it to the front. A closed panel is
 * destroyed, not hidden: the page's next window.open for that name creates
 * a fresh one.
 *
 * <p>The layer is full-screen and above the tank, so every drag in the
 * window lands here first; a drop outside every panel would be lost instead
 * of reaching the tank's drop import, so {@link #dispatchDragEvent} routes
 * such drags to the tank (see {@link #attachTank}).
 */
// Built in code with its listener, never inflated from a layout, so it has
// no constructor for the layout tools (ViewConstructor).
@SuppressLint("ViewConstructor")
final class PanelLayer extends ViewGroup {
    /** Told whenever the visible panels change: how many, and whether
     *  together they cover the whole layer (the tank's area). */
    interface Listener {
        void onPanelsChanged(int visibleCount, boolean tankCovered);
    }

    private static final class Panel {
        boolean pending = true;
        String page = "";
        Optional<PanelSizes.Size> sizeDp = Optional.empty();
    }

    private final Map<WebView, Panel> panels = new HashMap<>();
    private final Listener listener;
    // Last notified (count, covered), so a change fires once.
    private int lastCount = -1;
    private boolean lastCovered;
    // A view is destroyed after the callback that closed it has returned
    // (WebView must not be destroyed inside its own callbacks). Not
    // View.post: that never runs once the layer is detached.
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    /** The tank, which receives drags that miss every panel; set once. */
    private WebView tank;
    /**
     * Where a drag that started outside every panel is being routed, or
     * null for one that started over a panel (stock dispatch then). A
     * drag is routed by where it started, so moving over a panel mid-drag
     * does not hand it over.
     */
    private WebView dragTarget;

    PanelLayer(Context context, Listener listener) {
        super(context);
        this.listener = listener;
    }

    /** The tank WebView; drags outside all panels are handed to it. */
    void attachTank(WebView tank) {
        this.tank = tank;
    }

    /** Adds a new window.open child, invisible until {@link #show}. */
    void addPending(WebView child) {
        panels.put(child, new Panel());
        child.setVisibility(View.INVISIBLE);
        addView(child);
    }

    boolean isPending(WebView view) {
        Panel panel = panels.get(view);
        return panel != null && panel.pending;
    }

    /**
     * Shows a child as the panel for the app page at `path`, or resizes an
     * open panel that navigated to another page. Ignores unknown views
     * (the tank).
     */
    void show(WebView view, String path) {
        Panel panel = panels.get(view);
        if (panel == null) {
            return;
        }
        panel.page = PanelSizes.pageName(path);
        panel.sizeDp = PanelSizes.forPath(path);
        requestLayout();
        if (!panel.pending) {
            return;
        }
        panel.pending = false;
        view.setVisibility(View.VISIBLE);
        bringChildToFront(view);
        notifyIfChanged();
    }

    /** Brings a visible panel to the front. Ignores other views. */
    void bringPanelToFront(WebView view) {
        Panel panel = panels.get(view);
        if (panel == null || panel.pending) {
            return;
        }
        bringChildToFront(view);
    }

    /** Removes and destroys a panel or pending child. Ignores other views. */
    void close(WebView view) {
        Panel panel = panels.remove(view);
        if (panel == null) {
            return;
        }
        view.setVisibility(View.GONE);
        mainHandler.post(() -> {
            removeView(view);
            view.destroy();
        });
        if (!panel.pending) {
            notifyIfChanged();
        }
    }

    /** Closes the frontmost visible panel; false when none is open. */
    boolean closeTop() {
        for (int i = getChildCount() - 1; i >= 0; i--) {
            View child = getChildAt(i);
            Panel panel = panels.get(child);
            if (panel != null && !panel.pending) {
                close((WebView) child);
                return true;
            }
        }
        return false;
    }

    /** The visible panel showing a page ("stats.html"), if any. */
    Optional<WebView> findByPage(String page) {
        for (Map.Entry<WebView, Panel> entry : panels.entrySet()) {
            Panel panel = entry.getValue();
            if (!panel.pending && panel.page.equals(page)) {
                return Optional.of(entry.getKey());
            }
        }
        return Optional.empty();
    }

    /** Every panel and pending child, for lifecycle calls. */
    List<WebView> webViews() {
        return new ArrayList<>(panels.keySet());
    }

    /** Removes and destroys everything at once (the Activity is going away). */
    void destroyAll() {
        List<WebView> views = webViews();
        panels.clear();
        dragTarget = null;
        removeAllViews();
        for (WebView view : views) {
            view.destroy();
        }
    }

    /**
     * Routes a drag by where it started: outside every visible panel the
     * whole drag goes to the tank (its drop import), over a panel stock
     * dispatch delivers it to the panel.
     */
    @Override
    public boolean dispatchDragEvent(DragEvent event) {
        switch (event.getAction()) {
            case DragEvent.ACTION_DRAG_STARTED:
                dragTarget = tank != null
                        && outsideVisiblePanels(event.getX(), event.getY())
                        ? tank : null;
                break;
            case DragEvent.ACTION_DRAG_ENDED:
                dragTarget = null;
                break;
            default:
                break;
        }
        if (dragTarget != null) {
            return dragTarget.dispatchDragEvent(event);
        }
        return super.dispatchDragEvent(event);
    }

    /** Whether (x, y) is outside every visible panel's bounds. */
    private boolean outsideVisiblePanels(float x, float y) {
        List<int[]> rects = new ArrayList<>();
        for (int i = 0; i < getChildCount(); i++) {
            View child = getChildAt(i);
            if (child.getVisibility() == View.VISIBLE) {
                rects.add(new int[] {child.getLeft(), child.getTop(),
                                     child.getRight(), child.getBottom()});
            }
        }
        return PanelHitTest.outsideAll(x, y, rects);
    }

    /** Visible, non-pending panels right now; MainActivity re-applies the
     *  back callback from it on start. */
    int visibleCount() {
        int count = 0;
        for (Panel panel : panels.values()) {
            if (!panel.pending) {
                count++;
            }
        }
        return count;
    }

    /** Whether the visible panels covered the whole layer at the last
     *  layout; MainActivity re-applies the tank pause from it on start. */
    boolean tankCovered() {
        return lastCovered;
    }

    /** Fires the listener when the visible count or the coverage changed.
     *  Coverage is computed from the laid-out bounds, so onLayout calls
     *  this too — a panel shown is positioned a frame later. */
    private void notifyIfChanged() {
        int count = visibleCount();
        boolean covered = computeCovered();
        if (count == lastCount && covered == lastCovered && lastCount >= 0) {
            return;
        }
        lastCount = count;
        lastCovered = covered;
        listener.onPanelsChanged(count, covered);
    }

    /** Union of the visible panels' bounds over the layer's bounds. */
    private boolean computeCovered() {
        int w = getWidth();
        int h = getHeight();
        List<int[]> rects = new ArrayList<>();
        for (int i = 0; i < getChildCount(); i++) {
            View child = getChildAt(i);
            if (child.getVisibility() == View.VISIBLE) {
                rects.add(new int[]{child.getLeft(), child.getTop(),
                                    child.getRight(), child.getBottom()});
            }
        }
        return PanelCover.covers(w, h,
            rects.toArray(new int[0][]));
    }

    @Override
    public boolean onInterceptTouchEvent(MotionEvent event) {
        // Only watches: a touch on a panel raises it and still reaches it.
        if (event.getActionMasked() != MotionEvent.ACTION_DOWN) {
            return false;
        }
        for (int i = getChildCount() - 1; i >= 0; i--) {
            View child = getChildAt(i);
            if (child.getVisibility() != View.VISIBLE) {
                continue;
            }
            if (event.getX() >= child.getLeft() && event.getX() < child.getRight()
                    && event.getY() >= child.getTop() && event.getY() < child.getBottom()) {
                if (i != getChildCount() - 1) {
                    bringChildToFront(child);
                }
                break;
            }
        }
        return false;
    }

    @Override
    public boolean shouldDelayChildPressedState() {
        return false;
    }

    @Override
    protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
        int width = MeasureSpec.getSize(widthMeasureSpec);
        int height = MeasureSpec.getSize(heightMeasureSpec);
        setMeasuredDimension(width, height);
        // Read per pass: the Activity handles density changes itself.
        float density = getResources().getDisplayMetrics().density;
        for (int i = 0; i < getChildCount(); i++) {
            View child = getChildAt(i);
            if (child.getVisibility() == View.GONE) {
                continue;
            }
            PanelSizes.Size size = sizeOf(child, width, height, density);
            child.measure(MeasureSpec.makeMeasureSpec(size.width, MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(size.height, MeasureSpec.EXACTLY));
        }
    }

    @Override
    protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        int width = right - left;
        int height = bottom - top;
        for (int i = 0; i < getChildCount(); i++) {
            View child = getChildAt(i);
            if (child.getVisibility() == View.GONE) {
                continue;
            }
            int childLeft = (width - child.getMeasuredWidth()) / 2;
            int childTop = (height - child.getMeasuredHeight()) / 2;
            child.layout(childLeft, childTop, childLeft + child.getMeasuredWidth(),
                    childTop + child.getMeasuredHeight());
        }
        notifyIfChanged();
    }

    /** A panel's clamped size; pending children fill the layer. */
    private PanelSizes.Size sizeOf(View child, int width, int height, float density) {
        Panel panel = panels.get(child);
        Optional<PanelSizes.Size> desired = panel == null
                ? Optional.empty()
                : panel.sizeDp.map(dp -> PanelSizes.toPixels(dp, density));
        return PanelSizes.fit(desired, width, height);
    }
}
