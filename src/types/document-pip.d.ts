/**
 * Document Picture-in-Picture API 类型声明
 */
declare var documentPictureInPicture: DocumentPictureInPicture | undefined;

declare interface DocumentPictureInPicture extends EventTarget {
    readonly window: Window | null;
    requestWindow(options?: IDocumentPictureInPictureOptions): Promise<Window>;
}

declare interface IDocumentPictureInPictureOptions {
    height?: number;
    width?: number;
}
