import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpResponse } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import {
  API, type BulkRequest, type BulkResponse, type ExportRequest, type M2O, type NameSearchRequest,
  type ReadGroupRequest, type ReadGroupResponse, type SearchRequest, type SearchResponse,
} from '@ecms/shared';

/** Typed client for the generic model engine (/api/m/:model/...). Same URLs on platform and center hosts. */
@Injectable({ providedIn: 'root' })
export class ModelApi {
  private http = inject(HttpClient);

  search<T = Record<string, unknown>>(model: string, req: SearchRequest): Observable<SearchResponse<T>> {
    return this.http.post<SearchResponse<T>>(API.search(model), req);
  }
  readGroup(model: string, req: ReadGroupRequest): Observable<ReadGroupResponse> {
    return this.http.post<ReadGroupResponse>(API.readGroup(model), req);
  }
  nameSearch(model: string, req: NameSearchRequest): Observable<M2O[]> {
    return this.http.post<M2O[]>(API.nameSearch(model), req);
  }
  get<T = Record<string, unknown>>(model: string, id: number): Observable<T & { id: number }> {
    return this.http.get<T & { id: number }>(API.record(model, id));
  }
  create<T = Record<string, unknown>>(model: string, values: Record<string, unknown>): Observable<T & { id: number }> {
    return this.http.post<T & { id: number }>(API.m(model), values);
  }
  update<T = Record<string, unknown>>(model: string, id: number, values: Record<string, unknown>): Observable<T & { id: number }> {
    return this.http.patch<T & { id: number }>(API.record(model, id), values);
  }
  /** Archives when the model is archivable, deletes otherwise. */
  remove(model: string, id: number): Observable<void> {
    return this.http.delete<void>(API.record(model, id));
  }
  bulk(model: string, req: BulkRequest): Observable<BulkResponse> {
    return this.http.post<BulkResponse>(API.bulk(model), req);
  }
  /** Downloads an export; resolves to {blob, filename}. */
  exportFile(model: string, req: ExportRequest): Observable<{ blob: Blob; filename: string }> {
    return this.http.post(API.export(model), req, { observe: 'response', responseType: 'blob' }).pipe(map((r) => toFile(r, `${model}.${req.format}`)));
  }
  /** GET a binary (xlsx template, error file) as {blob, filename}. */
  download(url: string, fallbackName: string): Observable<{ blob: Blob; filename: string }> {
    return this.http.get(url, { observe: 'response', responseType: 'blob' }).pipe(map((r) => toFile(r, fallbackName)));
  }
}

function toFile(r: HttpResponse<Blob>, fallback: string): { blob: Blob; filename: string } {
  const cd = r.headers.get('Content-Disposition') ?? '';
  const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) ?? /filename="?([^";]+)"?/i.exec(cd);
  return { blob: r.body as Blob, filename: m ? decodeURIComponent(m[1]!) : fallback };
}

/** Trigger a browser download of a blob. */
export function saveBlob(file: { blob: Blob; filename: string }): void {
  const url = URL.createObjectURL(file.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
