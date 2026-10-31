package io.wisechronicle.common;

/** Implemented only by control-service; other services resolve sessions through its API. */
public interface LocalIdentity { CurrentUser user(String id); }
