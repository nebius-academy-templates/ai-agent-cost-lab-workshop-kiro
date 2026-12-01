/**
 * Catalog controller — drives the catalog data grid: query state, paging, filters, and view state.
 *
 * The URL is the source of truth: the grid state is read from the query params on init and on every
 * route change. The toolbar and pager only navigate; the resulting route change triggers the load.
 */
import { Injectable, type OnDestroy } from '@angular/core';
import { ActivatedRoute, Router, type ParamMap } from '@angular/router';
import { BehaviorSubject, Subject, Subscription, catchError, of, switchMap, tap, type Observable } from 'rxjs';
import {
  CATALOG,
  CATEGORIES,
  CatalogApi,
  SORT_OPTIONS,
  queryKey,
  type CatalogQuery,
  type CatalogState,
  type Category,
  type EmptyReason,
  type ProductPage,
  type SortOption,
} from './catalog.types';

@Injectable()
export class CatalogController implements OnDestroy {
  private readonly state = new BehaviorSubject<CatalogState>({ status: 'idle' });
  readonly state$: Observable<CatalogState> = this.state.asObservable();

  /** Current query — read by the component to populate the toolbar controls. */
  current: CatalogQuery = defaultQuery();

  private readonly requests = new Subject<CatalogQuery>();
  private readonly cache = new Map<string, ProductPage>();
  private lastPage?: ProductPage;
  private subscriptions = new Subscription();

  constructor(
    private readonly api: CatalogApi,
    private readonly route: ActivatedRoute,
    private readonly router: Router,
  ) {}

  init(): void {
    this.subscriptions.unsubscribe();
    this.subscriptions = new Subscription();

    // switchMap cancels the in-flight request when a newer query arrives, so a stale response
    // can never overwrite a newer one.
    this.subscriptions.add(
      this.requests
        .pipe(
          switchMap((query) => {
            const cached = this.cache.get(queryKey(query));
            if (cached) return of<CatalogState>(this.toState(cached, query));
            // Stale-while-revalidate: keep the previous results visible while an uncached query loads.
            this.state.next(this.lastPage ? { status: 'results', page: this.lastPage, revalidating: true } : { status: 'loading' });
            return this.api.list(query).pipe(
              tap((page) => this.cache.set(queryKey(query), page)),
              switchMap((page) => of<CatalogState>(this.toState(page, query))),
              catchError((err: unknown) => of<CatalogState>({ status: 'error', message: messageOf(err) })),
            );
          }),
        )
        .subscribe((next) => {
          if (next.status === 'results') this.lastPage = next.page;
          this.state.next(next);
        }),
    );

    this.subscriptions.add(
      this.route.queryParamMap.subscribe((params) => {
        this.current = queryFromParams(params);
        this.requests.next(this.current);
      }),
    );
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  setPage(page: number): void {
    this.navigate({ page: isValidPage(page) ? page : CATALOG.DEFAULT_PAGE });
  }

  setSort(sort: SortOption): void {
    this.navigate({ sort, page: CATALOG.DEFAULT_PAGE });
  }

  setCategory(category: Category | undefined): void {
    this.navigate({ category: category ?? null, page: CATALOG.DEFAULT_PAGE });
  }

  setQuery(q: string): void {
    this.navigate({ q: q.trim() || null, page: CATALOG.DEFAULT_PAGE });
  }

  private navigate(queryParams: Record<string, string | number | null>): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge' });
  }

  private toState(page: ProductPage, query: CatalogQuery): CatalogState {
    if (page.items.length) return { status: 'results', page, revalidating: false };
    return { status: 'empty', reason: emptyReason(page, query) };
  }
}

function defaultQuery(): CatalogQuery {
  return { page: CATALOG.DEFAULT_PAGE, pageSize: CATALOG.DEFAULT_PAGE_SIZE, sort: CATALOG.DEFAULT_SORT };
}

function isValidPage(page: number): boolean {
  return Number.isInteger(page) && page >= 1;
}

/** Read and validate the grid state from the URL. Anything absent or invalid falls back to its default. */
function queryFromParams(params: ParamMap): CatalogQuery {
  const rawPage = params.get('page');
  const page = rawPage !== null && /^\d+$/.test(rawPage) && Number(rawPage) >= 1 ? Number(rawPage) : CATALOG.DEFAULT_PAGE;
  const rawSort = params.get('sort');
  const sort = SORT_OPTIONS.find((s) => s === rawSort) ?? CATALOG.DEFAULT_SORT;
  const rawCategory = params.get('category');
  const category = CATEGORIES.find((c) => c === rawCategory);
  const q = params.get('q')?.trim() || undefined;
  return { ...defaultQuery(), page, sort, category, q };
}

function emptyReason(page: ProductPage, query: CatalogQuery): EmptyReason {
  if (page.total > 0) return 'out-of-range';
  return query.category || query.q ? 'no-match' : 'no-products';
}

function messageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  return 'Failed to load catalog.';
}
